import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import {
  pickInvitationTokens,
  withInvitationTokens,
  type InvitationTokens,
} from '@/lib/invitations'
import { renewSession } from '@/lib/session-renewal'

// The existing account's invitation link. Reachable signed out: it carries the
// token to sign-in itself, which a redirect from here would drop (#45).
const INVITATION_LINK_PATH = '/company/invitations/accept'

export async function proxy(request: NextRequest) {
  if (request.nextUrl.pathname === INVITATION_LINK_PATH) return NextResponse.next()
  if (!request.cookies.has('lw_buyer_session')) return redirectToLogin(request)

  const response = NextResponse.next()
  const outcome = await renewSession(request, response)
  if (outcome === 'ended') return redirectToLogin(request, joinToken(request))
  if (outcome === 'unavailable') return unavailable()
  return response
}

/** A page to reload, shown when the Buyer's session can't be renewed just now. */
function unavailable() {
  const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Temporarily unavailable</title>
<body style="font-family: system-ui, sans-serif; max-width: 32rem; margin: 20vh auto; padding: 0 1rem">
<h1>We can’t load this page right now</h1>
<p>You’re still signed in. Wait a moment, then <a href="">try again</a>. If that doesn’t help, <a href="/login">sign in again</a>.</p>
`
  return new NextResponse(html, {
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Retry-After': '5',
    },
  })
}

/** The invitation token a link to `/join` carries. */
function joinToken({ nextUrl }: NextRequest): InvitationTokens {
  if (nextUrl.pathname !== '/join') return {}
  return pickInvitationTokens({ company_invitation_token: nextUrl.searchParams.get('token') })
}

function redirectToLogin(request: NextRequest, invitation: InvitationTokens = {}) {
  const loginUrl = new URL(withInvitationTokens('/login', invitation), request.url)
  loginUrl.searchParams.set('from', request.nextUrl.pathname)
  return NextResponse.redirect(loginUrl)
}

export const config = {
  matcher: [
    '/dashboard/:path*',
    '/search/:path*',
    '/wallet/:path*',
    '/purchases/:path*',
    '/api-keys/:path*',
    '/catalog/:path*',
    '/exports/:path*',
    '/company/:path*',
    '/join/:path*',
  ],
}
