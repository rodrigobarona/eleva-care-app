import type { OgFormat } from './brand';

/**
 * Share image URLs (client-safe). Every card is addressed by what it shows —
 * an expert's username, a service slug, a site page — and drawn from the
 * database, so the URL can't put arbitrary text on an Eleva-branded image.
 *
 *   /api/og/expert/<username>
 *   /api/og/service/<username>/<eventSlug>
 *   /api/og/page/<home|about|history|trust|legal>
 *
 * Query: `locale` (card language), `format` (og | square | story), `v`
 * (content version, busts caches), `invite` (private booking token) and
 * `doc` (legal/trust document).
 */

type CardOptions = {
  locale: string;
  format?: OgFormat;
  /** Content version from the card data loader. */
  version?: string;
};

function withQuery(path: string, params: Record<string, string | null | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) query.set(key, value);
  }
  const search = query.toString();
  return search ? `${path}?${search}` : path;
}

export function expertCardPath(username: string, { locale, format, version }: CardOptions) {
  return withQuery(`/api/og/expert/${encodeURIComponent(username)}`, {
    locale,
    format: format === 'og' ? undefined : format,
    v: version,
  });
}

export function serviceCardPath(
  username: string,
  eventSlug: string,
  { locale, format, version, invite }: CardOptions & { invite?: string | null },
) {
  return withQuery(
    `/api/og/service/${encodeURIComponent(username)}/${encodeURIComponent(eventSlug)}`,
    { locale, format: format === 'og' ? undefined : format, v: version, invite },
  );
}

export function pageCardPath(
  key: string,
  { locale, format, doc }: CardOptions & { doc?: string | null },
) {
  return withQuery(`/api/og/page/${encodeURIComponent(key)}`, {
    locale,
    format: format === 'og' ? undefined : format,
    doc,
  });
}
