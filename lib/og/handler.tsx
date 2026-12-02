import { defaultLocale, type Locale, locales } from '@/lib/i18n/routing';
import 'server-only';

import { isOgFormat, type OgFormat } from './brand';
import { getPageCardData, type OgPageKey } from './data';
import { loadSitePhoto, renderCard } from './render';
import { PageCard } from './templates';

/** `locale` and `format` from a share image request, with safe defaults. */
export function parseCardQuery(searchParams: URLSearchParams): {
  locale: Locale;
  format: OgFormat;
} {
  const locale = searchParams.get('locale');
  const format = searchParams.get('format');
  return {
    locale: (locales as readonly string[]).includes(locale ?? '')
      ? (locale as Locale)
      : defaultLocale,
    format: isOgFormat(format) ? format : 'og',
  };
}

/** Photo crop sizes per format: drawn at 1.5× so they stay sharp. */
export const PHOTO_SIZES = {
  arch: { og: [352, 478], square: [400, 470], story: [540, 660] },
  ticket: { og: [302, 300], square: [362, 400], story: [518, 500] },
} as const satisfies Record<string, Record<OgFormat, readonly [number, number]>>;

export function scaled([width, height]: readonly [number, number]): [number, number] {
  return [Math.round(width * 1.5), Math.round(height * 1.5)];
}

export async function renderPageCard(
  key: OgPageKey,
  locale: Locale,
  format: OgFormat,
  doc?: string | null,
): Promise<Response> {
  const data = await getPageCardData(key, locale, doc);
  const photo = data.photoFile
    ? await loadSitePhoto(data.photoFile, ...scaled(PHOTO_SIZES.arch[format]))
    : null;
  return renderCard(<PageCard format={format} {...data} photo={photo} />, format);
}

/**
 * Runs a card renderer; on any failure, sends crawlers the static brand image
 * instead of an error (a broken preview is worse than a plain one).
 */
export async function withFallback(
  request: Request,
  label: string,
  render: () => Promise<Response>,
): Promise<Response> {
  try {
    return await render();
  } catch (error) {
    console.error(`[og] Could not render ${label}`, error);
    return Response.redirect(new URL('/img/eleva-care-share.png', request.url), 302);
  }
}
