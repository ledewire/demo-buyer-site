import { readdirSync } from 'node:fs'
import { beforeEach, describe, it, expect, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { renewSession } from '@/lib/session-renewal'
import { config, proxy } from './proxy'

vi.mock('@/lib/session-renewal', () => ({ renewSession: vi.fn() }))

const SIGNED_IN = 'lw_buyer_session=x'

function visit(path: string, cookie?: string) {
  return proxy(
    new NextRequest(`http://localhost${path}`, cookie ? { headers: { cookie } } : undefined),
  )
}

describe('proxy', () => {
  beforeEach(() => {
    vi.mocked(renewSession).mockReset().mockResolvedValue('active')
  })

  it('sends a signed-out buyer to sign-in from a protected page', async () => {
    const res = await visit('/company/members')
    expect(res.status).toBe(307)
    const location = new URL(res.headers.get('location') ?? '')
    expect(location.pathname).toBe('/login')
    expect(location.searchParams.get('from')).toBe('/company/members')
    expect(renewSession).not.toHaveBeenCalled()
  })

  it('runs on every buyer page, each of which needs it to renew the session', () => {
    const sections = readdirSync('src/app/(buyer)', { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `/${entry.name}/:path*`)

    expect(sections).toContain('/wallet/:path*')
    expect([...config.matcher].sort()).toEqual(sections.sort())
  })

  it('lets a signed-in buyer through', async () => {
    expect((await visit('/company/members', SIGNED_IN)).headers.get('location')).toBeNull()
  })

  it('lets a signed-out invitee reach the invitation link, which carries its token to sign-in', async () => {
    const res = await visit('/company/invitations/accept?token=T')
    expect(res.headers.get('location')).toBeNull()
  })

  it('sends a renewed session to the page and to the browser', async () => {
    vi.mocked(renewSession).mockImplementation(async (_request, response) => {
      response.cookies.set('lw_buyer_session', 'renewed')
      return 'active'
    })

    const res = await visit('/wallet', SIGNED_IN)

    expect(res.headers.get('location')).toBeNull()
    expect(res.headers.get('set-cookie')).toContain('lw_buyer_session=renewed')
    // How Next hands a cookie set here to the page being rendered.
    expect(res.headers.get('x-middleware-set-cookie')).toContain('lw_buyer_session=renewed')
  })

  it('sends a buyer whose session has ended to sign-in, and leaves their cookie alone', async () => {
    vi.mocked(renewSession).mockResolvedValue('ended')

    const res = await visit('/wallet', SIGNED_IN)

    const location = new URL(res.headers.get('location') ?? '')
    expect(location.pathname).toBe('/login')
    expect(location.searchParams.get('from')).toBe('/wallet')
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  it('carries an invitation to sign-in when the session has ended', async () => {
    vi.mocked(renewSession).mockResolvedValue('ended')

    const res = await visit('/join?token=T', SIGNED_IN)

    const { searchParams } = new URL(res.headers.get('location') ?? '')
    expect(searchParams.get('company_invitation_token')).toBe('T')
  })

  it('offers a retry, and keeps the cookie, when the session cannot be renewed just now', async () => {
    vi.mocked(renewSession).mockResolvedValue('unavailable')

    const res = await visit('/wallet', SIGNED_IN)

    expect(res.status).toBe(503)
    expect(res.headers.get('retry-after')).toBe('5')
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('set-cookie')).toBeNull()
    const html = await res.text()
    expect(html).toContain('try again')
    expect(html).toContain('href="/login"')
  })
})
