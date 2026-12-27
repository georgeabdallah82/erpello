import { NextResponse, type NextRequest } from 'next/server'

// Runs before every page and API route. It opens no database and decides nothing about companies.
const production = process.env.NODE_ENV === 'production'
// The page where a customer pays opens the card gateway's own secure page, and nothing else outside Erpello.
const GATEWAY = ' https://epayment.areeba.com'
function policy(nonce: string, pays: boolean) {
  const also = pays ? GATEWAY : ''
  return [
    "default-src 'self'", `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${production ? '' : " 'unsafe-eval'"}`, "style-src 'self' 'unsafe-inline'", `img-src 'self' data: blob:${also}`,
    "font-src 'self'", "worker-src 'self'", `connect-src 'self'${also}`, ...(pays ? [`frame-src 'self'${also}`] : []), "object-src 'none'", "base-uri 'self'", `form-action 'self'${also}`, "frame-ancestors 'none'",
  ].join('; ')
}
// A change must come from Erpello's own pages. Browsers send Origin with every POST, PATCH and DELETE; a request
// without one is not a browser (no cookie is attached for it by anyone else's page).
function crossSite(request: NextRequest) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return false
  const origin = request.headers.get('origin')
  if (!origin) return request.headers.get('sec-fetch-site') === 'cross-site'
  try { return new URL(origin).host !== request.headers.get('host') } catch { return true }
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  const nonce = btoa(crypto.randomUUID()), csp = policy(nonce, pathname.startsWith('/l/'))
  let response: NextResponse
  if (crossSite(request)) {
    const message = request.cookies.get('erpello_lang')?.value === 'ar' ? '\u062c\u0627\u0621 \u0647\u0630\u0627 \u0627\u0644\u0637\u0644\u0628 \u0645\u0646 \u0645\u0648\u0642\u0639 \u0622\u062e\u0631 \u0641\u062a\u0645 \u0631\u0641\u0636\u0647.' : 'This request came from another website and was refused.'
    response = NextResponse.json({ error: message }, { status: 403 })
  } else if (pathname === '/') response = NextResponse.redirect(new URL('/admin', request.url))
  else {
    const headers = new Headers(request.headers)
    headers.set('x-nonce', nonce); headers.set('Content-Security-Policy', csp); headers.set('x-pathname', pathname)
    response = NextResponse.next({ request: { headers } })
  }
  if (!pathname.startsWith('/api/')) response.headers.set('Content-Security-Policy', csp)
  response.headers.set('X-Content-Type-Options', 'nosniff')
  response.headers.set('X-Frame-Options', 'DENY')
  // A one-use or private link must not leak through the Referer header.
  response.headers.set('Referrer-Policy', /^\/((operator\/)?join|l)\//.test(pathname) ? 'no-referrer' : 'strict-origin-when-cross-origin')
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  if (production) response.headers.set('Strict-Transport-Security', 'max-age=31536000')
  return response
}
export const config = { matcher: ['/((?!_next/static|_next/image|brand/|.*\\.(?:ico|svg|png|webmanifest)$).*)', '/api/:path*'] }
