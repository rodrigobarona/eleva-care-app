import { getServiceCardData } from '@/lib/og/data';
import {
  parseCardQuery,
  PHOTO_SIZES,
  renderPageCard,
  scaled,
  withFallback,
} from '@/lib/og/handler';
import { loadPortrait, renderCard } from '@/lib/og/render';
import { ServiceCard } from '@/lib/og/templates';
import type { NextRequest } from 'next/server';

/**
 * Share card for a service's booking page (`?locale=&format=`). With a valid
 * private booking token (`?invite=`), the ticket shows the reserved time.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ username: string; eventSlug: string }> },
) {
  const { username, eventSlug } = await params;
  const { searchParams } = request.nextUrl;
  const { locale, format } = parseCardQuery(searchParams);

  return withFallback(request, `service card for ${username}/${eventSlug}`, async () => {
    const data = await getServiceCardData(username, eventSlug, locale, searchParams.get('invite'));
    if (!data) return renderPageCard('home', locale, format);

    const photo = await loadPortrait(data.photoUrl, ...scaled(PHOTO_SIZES.ticket[format]));
    const response = await renderCard(
      <ServiceCard format={format} {...data} photo={photo} />,
      format,
    );
    // A private invitation is for one person: keep it out of shared caches.
    if (data.slot) response.headers.set('Cache-Control', 'private, max-age=3600');
    return response;
  });
}
