import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inspect } from 'node:util'
import { NextRequest, NextResponse } from 'next/server'
import { sealData, unsealData } from 'iron-session'
import { renewSession } from './session-renewal'

const SECRET = vi.hoisted(() => 'renewal-test-secret-0123456789abcdef')
vi.mock('./config', () => ({
  config: { ledewireBaseUrl: 'https://api.example', sessionSecret: SECRET, isProduction: true },
}))

const SECOND = 1000
const MINUTE = 60 * SECOND
const NOW = new Date('2026-12-10T12:00:00Z')

const fetchMock = vi.fn<typeof fetch>()

/** Runs the renewal for a Buyer whose access token has `msLeft` to go. */
async function renew(msLeft: number, session: Record<string, unknown> = {}) {
  const cookie = await sealData(
    { accessToken: 'old', refreshToken: 'refresh', expiresAt: Date.now() + msLeft, ...session },
    { password: SECRET },
  )
  const request = new NextRequest('http://localhost/wallet', {
    headers: { cookie: `lw_buyer_session=${cookie}` },
  })
  const response = NextResponse.next()
  const outcome = await renewSession(request, response)
  return { outcome, saved: response.cookies.get('lw_buyer_session') }
}

describe('renewSession', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fetchMock.mockReset()
    fetchMock.mockImplementation(async () =>
      Response.json({
        access_token: 'new',
        refresh_token: 'new-refresh',
        expires_at: '2026-12-10T12:30:00Z',
      }),
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it.each([
    ['expired', -5 * MINUTE],
    ['about to expire', 30 * SECOND],
    ['just inside two minutes from expiring', 119 * SECOND],
  ])('saves a renewed session when the token is %s', async (_label, msLeft) => {
    const { outcome, saved } = await renew(msLeft)

    expect(outcome).toBe('active')
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      'https://api.example/v1/auth/token/refresh',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ refresh_token: 'refresh' }),
      }),
    )
    expect(await unsealData(saved?.value ?? '', { password: SECRET })).toEqual({
      accessToken: 'new',
      refreshToken: 'new-refresh',
      expiresAt: Date.parse('2026-12-10T12:30:00Z'),
    })
    expect(saved).toMatchObject({ httpOnly: true, secure: true, sameSite: 'strict' })
  })

  // The API's refresh tokens work once, then for 60 seconds more (ledewire/api#2060).
  it('renews for every one of several requests at once', async () => {
    let current = 'refresh'
    let replaced: string | undefined
    let count = 0
    fetchMock.mockImplementation(async (_url, init) => {
      const { refresh_token } = JSON.parse(String(init?.body))
      if (refresh_token === current) {
        replaced = current
        current = `refresh-${++count}`
      } else if (refresh_token !== replaced) {
        return Response.json({}, { status: 401 })
      }
      return Response.json({
        access_token: 'new',
        refresh_token: current,
        expires_at: '2026-12-10T12:30:00Z',
      })
    })

    const renewals = await Promise.all(Array.from({ length: 5 }, () => renew(-MINUTE)))

    for (const { outcome, saved } of renewals) {
      expect(outcome).toBe('active')
      // Whichever response reaches the browser last, it holds the token that still works.
      expect(await unsealData(saved?.value ?? '', { password: SECRET })).toMatchObject({
        refreshToken: 'refresh-1',
      })
    }
  })

  it('leaves a token with time left alone', async () => {
    const { outcome, saved } = await renew(121 * SECOND)

    expect(outcome).toBe('active')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(saved).toBeUndefined()
  })

  it.each([401, 400, 422])(
    'ends the session when the API rejects the token (%i), and leaves the cookie alone',
    async (status) => {
      fetchMock.mockResolvedValue(Response.json({}, { status }))

      const { outcome, saved } = await renew(-MINUTE)

      expect(outcome).toBe('ended')
      expect(saved).toBeUndefined()
    },
  )

  it.each([408, 429, 500, 503])('keeps the cookie when the API answers %i', async (status) => {
    fetchMock.mockResolvedValue(Response.json({}, { status }))

    const { outcome, saved } = await renew(-MINUTE)

    expect(outcome).toBe('unavailable')
    expect(saved).toBeUndefined()
  })

  it.each([
    ['the API cannot be reached', () => Promise.reject(new TypeError('fetch failed'))],
    ['the answer is not JSON', async () => new Response('<html>')],
    ['the answer carries no tokens', async () => Response.json({})],
  ])('keeps the cookie when %s', async (_label, answer) => {
    fetchMock.mockImplementation(answer)

    const { outcome, saved } = await renew(-MINUTE)

    expect(outcome).toBe('unavailable')
    expect(saved).toBeUndefined()
  })

  it.each([
    [11, 'active'],
    [9, 'unavailable'],
  ])('lets a page use an unrenewed token with %is left: %s', async (seconds, expected) => {
    fetchMock.mockResolvedValue(Response.json({}, { status: 503 }))

    expect((await renew(seconds * SECOND)).outcome).toBe(expected)
  })

  it('gives up on an API that does not answer', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')

    await renew(-MINUTE)

    expect(timeout).toHaveBeenCalledWith(5000)
    expect(fetchMock.mock.calls[0][1]?.signal).toBe(timeout.mock.results[0].value)
  })

  it('never logs the tokens', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'))

    await renew(-MINUTE, { refreshToken: 'secret-refresh' })

    expect(console.error).toHaveBeenCalled()
    expect(inspect(vi.mocked(console.error).mock.calls, { depth: null })).not.toContain(
      'secret-refresh',
    )
  })

  it('leaves a session with no refresh token to the page', async () => {
    const { outcome } = await renew(-MINUTE, { refreshToken: undefined })

    expect(outcome).toBe('active')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
