import type { NextRequest, NextResponse } from 'next/server'
import { getIronSession, nextProxyCookies } from 'iron-session'
import type { AuthTokenRefreshResponse } from '@ledewire/node'
import { config } from './config'
import { sessionOptions, type SessionData } from './session'

/**
 * Renew a token with less than this to go. The SDK refreshes one with under a minute left,
 * so this is longer: a page must not reach that point while it renders.
 */
const RENEW_WITHIN_MS = 2 * 60 * 1000

/** A page waits for the renewal, so don't let a slow API hold it up for long. */
const TIMEOUT_MS = 5000

/** Whether the Buyer is still signed in. */
export type SessionOutcome = 'active' | 'ended'

/**
 * Renews an access token that is about to expire, before the page is rendered, and
 * saves it on `response`.
 *
 * The SDK would renew it, but a Server Component can't write cookies: the new token can't be
 * saved, and the SDK takes that as a failed refresh and signs the Buyer out.
 *
 * The session ends only when the API rejects the refresh token. After any other failure the
 * cookie is kept, so the next request can try again.
 */
export async function renewSession(
  request: NextRequest,
  response: NextResponse,
): Promise<SessionOutcome> {
  const session = await getIronSession<SessionData>(
    nextProxyCookies(request, response),
    sessionOptions(),
  )
  if (!session.accessToken || !session.refreshToken) return 'active'
  if ((session.expiresAt ?? 0) - Date.now() > RENEW_WITHIN_MS) return 'active'

  try {
    const res = await fetch(`${config.ledewireBaseUrl}/v1/auth/token/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: session.refreshToken }),
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (isRejection(res.status)) {
      session.destroy()
      return 'ended'
    }
    if (!res.ok) throw new Error(`The API answered ${res.status}`)

    const tokens = (await res.json()) as Partial<AuthTokenRefreshResponse>
    const expiresAt = Date.parse(tokens.expires_at ?? '')
    if (!tokens.access_token || !tokens.refresh_token || Number.isNaN(expiresAt)) {
      throw new Error('The API answered without tokens')
    }
    session.accessToken = tokens.access_token
    session.refreshToken = tokens.refresh_token
    session.expiresAt = expiresAt
    await session.save()
  } catch (err) {
    console.error('[session] Could not renew the access token', err)
  }
  return 'active'
}

/** Whether the API refused the refresh token itself, rather than being busy (408, 429) or down. */
function isRejection(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429
}
