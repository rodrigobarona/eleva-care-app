import { toRoutingLocale } from '@/lib/utils/locale';
import {
  MY_PACKS_COOKIE,
  MY_PACKS_COOKIE_MAX_AGE_SECONDS,
  verifyMyPacksToken,
} from '@/lib/utils/server/my-packs-token';
import { NextRequest, NextResponse } from 'next/server';

/**
 * Opens a signed "My packs" link from an email (no auth: the signature is the
 * proof, see lib/utils/server/my-packs-token.ts).
 *
 * The token moves from the link into an http-only cookie and the visitor is
 * sent to the clean `/my-packs` URL. The page never has the token in its
 * address, so it does not reach analytics, error tracking or the browser
 * history of the page.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const page = new URL(`/${toRoutingLocale(searchParams.get('locale'))}/my-packs`, request.url);

  const token = searchParams.get('token');
  const access = verifyMyPacksToken(token);
  if (!token || !access) {
    page.searchParams.set('status', 'invalid-link');
    return redirect(page);
  }

  const response = redirect(page);
  const secondsLeft = Math.floor((access.expiresAt.getTime() - Date.now()) / 1000);
  response.cookies.set(MY_PACKS_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: Math.max(1, Math.min(MY_PACKS_COOKIE_MAX_AGE_SECONDS, secondsLeft)),
  });
  return response;
}

function redirect(url: URL) {
  const response = NextResponse.redirect(url, 303);
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}
