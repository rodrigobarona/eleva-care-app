import { isOgPageKey } from '@/lib/og/data';
import { parseCardQuery, renderPageCard, withFallback } from '@/lib/og/handler';
import type { NextRequest } from 'next/server';

/** Share card for a site page: home, about, history, trust, legal (`?doc=` for a document). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const { searchParams } = request.nextUrl;
  const { locale, format } = parseCardQuery(searchParams);

  return withFallback(request, `page card ${key}`, () =>
    renderPageCard(isOgPageKey(key) ? key : 'home', locale, format, searchParams.get('doc')),
  );
}
