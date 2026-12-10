import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { renewSession } from '@/lib/session-renewal'

// The existing account's invitation link. Reachable signed out: it carries the
// token to sign-in itself, which a redirect from here would drop (#45).
const INVITATION_LINK_PATH = '/company/invitations/accept'

export async function proxy(request: NextRequest) {
  if (request.nextUrl.pathname === INVITATION_LINK_PATH) return NextResponse.next()
  if (!request.cookies.has('lw_buyer_session')) return redirectToLogin(request)

  const response = NextResponse.next()
  if ((await renewSession(request, response)) === 'active') return response

  const redirect = redirectToLogin(request)
  response.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie))
  return redirect
}

function redirectToLogin(request: NextRequest) {
  const loginUrl = new URL('/login', request.url)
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
