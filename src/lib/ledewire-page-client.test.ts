import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { globSync, readFileSync } from 'node:fs'
import { AuthError } from '@ledewire/node'
import { createPageClient } from './ledewire'

const session = vi.hoisted(() => ({
  accessToken: 'access' as string | undefined,
  refreshToken: 'single-use-refresh',
  expiresAt: 0,
  save: vi.fn(),
  destroy: vi.fn(),
}))
vi.mock('./session', () => ({ getSession: async () => session }))
vi.mock('./config', () => ({ config: { ledewireBaseUrl: 'https://api.example' } }))

/** The real SDK, against an API that answers the balance with `status`. */
function api(status: number) {
  const fetchMock = vi.fn<typeof fetch>(async (input) =>
    String(input instanceof Request ? input.url : input).endsWith('/v1/auth/token/refresh')
      ? Response.json(
          { error: { code: 400, message: 'refresh_token is missing' } },
          { status: 400 },
        )
      : Response.json({ balance_cents: 1, error: { code: status, message: 'x' } }, { status }),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('createPageClient', () => {
  beforeEach(() => {
    session.accessToken = 'access'
    vi.clearAllMocks()
  })
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    ['has expired', -60_000],
    ['is about to expire', 30_000],
  ])('does not refresh a token that %s', async (_label, msLeft) => {
    session.expiresAt = Date.now() + msLeft
    const fetchMock = api(200)

    await (await createPageClient()).wallet.balance()

    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('throws AuthError on a 401, without spending the refresh token or touching the session', async () => {
    const fetchMock = api(401)

    await expect((await createPageClient()).wallet.balance()).rejects.toThrow(AuthError)

    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain('single-use-refresh')
    expect(session.save).not.toHaveBeenCalled()
    expect(session.destroy).not.toHaveBeenCalled()
  })

  it('is the client every page uses', () => {
    // `lib/company*` fetch for pages.
    const files = globSync(['src/app/**/{page,layout}.tsx', 'src/lib/company*.ts'])
    const onRouteClient = files.filter((file) =>
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- from the glob above
      /import .*createBuyerClient/.test(readFileSync(file, 'utf8')),
    )

    expect(files).toContain('src/lib/company.ts')
    expect(onRouteClient).toEqual([])
  })
})
