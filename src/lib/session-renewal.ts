import type { NextRequest, NextResponse } from 'next/server'
import { getIronSession, nextProxyCookies } from 'iron-session'
import type { AuthTokenRefreshResponse } from '@ledewire/node'
import { config } from './config'
import { sessionOptions, type SessionData } from './session'

/** Renew a token with less than this to go, so one can't run out while a page renders. */
const RENEW_WITHIN_MS = 2 * 60 * 1000

/** A token that couldn't be renewed is still used with at least this to go. */
const USABLE_MS = 10 * 1000

/** A page waits for the renewal, so don't let a slow API hold it up for long. */
const TIMEOUT_MS = 5000

/**
 * - `active`: the page has a token it can use.
 * - `ended`: the API rejected the refresh token, so the Buyer must sign in again.
 * - `unavailable`: the token has run out and couldn't be renewed just now.
 */
export type SessionOutcome = 'active' | 'ended' | 'unavailable'

/**
 * Renews an access token that is about to expire, before the page is rendered, and
 * saves it on `response`.
 *
 * A page can't do it: a Server Component can't write cookies, so the new token would be lost.
 *
 * The cookie is kept whatever goes wrong, rejection included: a request that lost a race to
 * renew must not clear the session the winner just saved.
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
    if (isRejection(res.status)) return 'ended'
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
    return 'active'
  } catch (err) {
    console.error('[session] Could not renew the access token', err)
    const msLeft = (session.expiresAt ?? 0) - Date.now()
    return msLeft > USABLE_MS ? 'active' : 'unavailable'
  }
}

/** Whether the API refused the refresh token itself, rather than being busy (408, 429) or down. */
function isRejection(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429
}
