import { getExpertCardData } from '@/lib/og/data';
import {
  parseCardQuery,
  PHOTO_SIZES,
  renderPageCard,
  scaled,
  withFallback,
} from '@/lib/og/handler';
import { loadPortrait, renderCard } from '@/lib/og/render';
import { ExpertCard } from '@/lib/og/templates';
import type { NextRequest } from 'next/server';

/** Share card for an expert's profile (`?locale=&format=og|square|story`). */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ username: string }> },
) {
  const { username } = await params;
  const { locale, format } = parseCardQuery(request.nextUrl.searchParams);

  return withFallback(request, `expert card for ${username}`, async () => {
    const data = await getExpertCardData(username, locale);
    // Unknown or unpublished: the brand card, nothing about the person.
    if (!data) return renderPageCard('home', locale, format);

    const photo = await loadPortrait(data.photoUrl, ...scaled(PHOTO_SIZES.arch[format]));
    return renderCard(<ExpertCard format={format} {...data} photo={photo} />, format);
  });
}
