import { ENV_HELPERS } from '@/config/env';
import { db } from '@/drizzle/db';
import { ShortLinkTable } from '@/drizzle/schema';
import { isShortLinkCode } from '@/lib/utils/server/short-links';
import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';

/**
 * eleva.care/i/<code>: redirects to the long URL behind a short link (e.g. a
 * private booking link). Unknown or expired codes go to the home page; an
 * expired private booking link would refuse the booking anyway.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const home = ENV_HELPERS.getBaseUrl();
  if (!isShortLinkCode(code)) return NextResponse.redirect(home, 302);

  const link = await db.query.ShortLinkTable.findFirst({
    where: eq(ShortLinkTable.code, code),
    columns: { targetUrl: true, expiresAt: true },
  });
  if (!link || (link.expiresAt && link.expiresAt.getTime() < Date.now())) {
    return NextResponse.redirect(home, 302);
  }

  const response = NextResponse.redirect(link.targetUrl, 302);
  // The target carries a personal invite token: keep it out of caches and
  // search engines.
  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.set('X-Robots-Tag', 'noindex');
  return response;
}
