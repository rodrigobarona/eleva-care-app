import { db } from '@/drizzle/db';
import { CategoryTable, EventTable, ProfileTable, ScheduleTable } from '@/drizzle/schema';
import { getCachedUserByUsername } from '@/lib/cache/clerk-cache';
import {
  CATEGORY_TRANSLATABLE_FIELDS,
  EVENT_TRANSLATABLE_FIELDS,
  localizeContent,
  PROFILE_TRANSLATABLE_FIELDS,
} from '@/lib/i18n/content';
import {
  CATEGORY_CONTENT_OPTIONS,
  expertContentOptions,
  expertLanguages,
  formatLanguageList,
  sessionLanguages,
} from '@/lib/i18n/public-content';
import type { Locale } from '@/lib/i18n/routing';
import { getIntlLocale } from '@/lib/i18n/utils';
import { verifyPrivateBookingToken } from '@/lib/utils/server/private-booking-token';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { getTranslations } from 'next-intl/server';
import { createHash } from 'node:crypto';
import { cache } from 'react';
import 'server-only';

/** Short stable hash of what a card shows, used as `v=` so caches refresh when it changes. */
function contentVersion(parts: unknown): string {
  return createHash('sha1').update(JSON.stringify(parts)).digest('base64url').slice(0, 10);
}

/**
 * What each share card shows, in the card's language. Loaded from the
 * database by username / service slug (never from the image URL), so a card
 * can only ever show real, published Eleva content.
 *
 * `version` hashes everything a card draws; image URLs carry it as `v=` so
 * caches and social networks fetch a fresh image when the content changes.
 */

const SITE_HOST = (() => {
  try {
    return new URL(process.env.NEXT_PUBLIC_APP_URL || 'https://eleva.care').host;
  } catch {
    return 'eleva.care';
  }
})();

/** "eleva.care/patimota" (no scheme, no locale prefix). */
export function displayUrl(path: string): string {
  return `${SITE_HOST}${path === '/' ? '' : path}`;
}

function formatPrice(cents: number, currency: string, locale: Locale): string {
  return new Intl.NumberFormat(getIntlLocale(locale), {
    style: 'currency',
    currency: currency.toUpperCase(),
    maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}

function expertName(profile: { firstName: string; lastName: string }): string {
  return `${profile.firstName} ${profile.lastName}`.replace(/\s+/g, ' ').trim();
}

type CategoryRow = typeof CategoryTable.$inferSelect;

function categoryName(category: CategoryRow | null | undefined, locale: Locale): string | null {
  if (!category) return null;
  return localizeContent(category, CATEGORY_TRANSLATABLE_FIELDS, locale, CATEGORY_CONTENT_OPTIONS)
    .name;
}

/** Cities of the time zones experts use, in each language ("hora de Lisboa"). */
const TIME_ZONE_CITIES: Record<string, Partial<Record<Locale, string>> & { en: string }> = {
  'Europe/Lisbon': { en: 'Lisbon', pt: 'Lisboa', 'pt-BR': 'Lisboa', es: 'Lisboa' },
  'Atlantic/Azores': { en: 'Azores', pt: 'Açores', 'pt-BR': 'Açores', es: 'Azores' },
  'Atlantic/Madeira': { en: 'Madeira', pt: 'Madeira', 'pt-BR': 'Madeira', es: 'Madeira' },
  'Europe/Madrid': { en: 'Madrid', pt: 'Madrid', 'pt-BR': 'Madri', es: 'Madrid' },
  'Europe/London': { en: 'London', pt: 'Londres', 'pt-BR': 'Londres', es: 'Londres' },
  'America/Sao_Paulo': { en: 'São Paulo', pt: 'São Paulo', 'pt-BR': 'São Paulo', es: 'São Paulo' },
};

function timeZoneCity(timeZone: string, locale: Locale): string {
  const known = TIME_ZONE_CITIES[timeZone];
  if (known) return known[locale] ?? known.en;
  return timeZone.split('/').pop()?.replace(/_/g, ' ') ?? timeZone;
}

/** A published profile and its Clerk user, or null (unknown or unpublished). */
const getPublishedProfile = cache(async (username: string) => {
  const user = await getCachedUserByUsername(username);
  if (!user) return null;
  const profile = await db.query.ProfileTable.findFirst({
    where: eq(ProfileTable.clerkUserId, user.id),
    with: { primaryCategory: true, secondaryCategory: true },
  });
  if (!profile?.published) return null;
  return { user, profile };
});

// ------------------------------------------------------------------ expert

export type ExpertCardData = {
  name: string;
  eyebrow: string;
  headline: string;
  chips: string[];
  photoUrl: string | null;
  verified: boolean;
  topExpert: string | null;
  sessions: string | null;
  price: string | null;
  url: string;
  cta: string;
  version: string;
};

export const getExpertCardData = cache(
  async (username: string, locale: Locale): Promise<ExpertCardData | null> => {
    const found = await getPublishedProfile(username);
    if (!found) return null;
    const { user, profile } = found;

    const [t, tExperts, events] = await Promise.all([
      getTranslations({ locale, namespace: 'OgImage' }),
      getTranslations({ locale, namespace: 'experts' }),
      db
        .select({ price: EventTable.price, currency: EventTable.currency })
        .from(EventTable)
        .where(and(eq(EventTable.clerkUserId, user.id), eq(EventTable.isActive, true))),
    ]);

    const localized = localizeContent(
      profile,
      PROFILE_TRANSLATABLE_FIELDS,
      locale,
      expertContentOptions(profile),
    );
    const primary = categoryName(profile.primaryCategory, locale);
    const secondary = categoryName(profile.secondaryCategory, locale);

    const paid = events.filter((event) => event.price > 0).sort((a, b) => a.price - b.price);
    const price = paid[0]
      ? t('fromPrice', { price: formatPrice(paid[0].price, paid[0].currency, locale) })
      : null;

    const spoken = sessionLanguages(expertLanguages(profile)).map((code) =>
      tExperts(`languageNames.${code}`),
    );
    const sessions = spoken.length
      ? tExperts('sessionsIn', { languages: formatLanguageList(spoken, getIntlLocale(locale)) })
      : null;

    const card = {
      name: expertName(profile),
      eyebrow: primary ?? t('expertEyebrow'),
      headline: localized.headline ?? '',
      chips: secondary && secondary !== primary ? [secondary] : [],
      photoUrl: profile.profilePicture || user.imageUrl || null,
      verified: profile.isVerified,
      topExpert: profile.isTopExpert ? tExperts('topExpert') : null,
      sessions,
      price,
      url: displayUrl(`/${username}`),
      cta: t('bookSession'),
    };
    return { ...card, version: contentVersion(card) };
  },
);

// ----------------------------------------------------------------- service

export type ServiceCardData = {
  eyebrow: string;
  serviceName: string;
  withExpert: string;
  expertName: string;
  verified: boolean;
  photoUrl: string | null;
  facts: Array<{ label: string; value: string }>;
  slot: { label: string; date: string; time: string } | null;
  cta: string;
  url: string;
  version: string;
};

/**
 * A service's card. Inactive (invite-only) services only get a card through
 * a valid private booking link for that exact service, which also puts the
 * reserved time on the ticket.
 */
export const getServiceCardData = cache(
  async (
    username: string,
    eventSlug: string,
    locale: Locale,
    inviteToken?: string | null,
  ): Promise<ServiceCardData | null> => {
    const found = await getPublishedProfile(username);
    if (!found) return null;
    const { user, profile } = found;

    const event = await db.query.EventTable.findFirst({
      where: and(eq(EventTable.clerkUserId, user.id), eq(EventTable.slug, eventSlug)),
    });
    if (!event) return null;

    const invite = inviteToken ? verifyPrivateBookingToken(inviteToken) : null;
    const validInvite =
      invite && invite.eventId === event.id && invite.clerkUserId === user.id ? invite : null;
    if (!event.isActive && !validInvite) return null;

    const t = await getTranslations({ locale, namespace: 'OgImage' });
    const localized = localizeContent(
      event,
      EVENT_TRANSLATABLE_FIELDS,
      locale,
      expertContentOptions(profile),
    );
    const name = expertName(profile);

    let slot: ServiceCardData['slot'] = null;
    if (validInvite) {
      const schedule = await db.query.ScheduleTable.findFirst({
        where: eq(ScheduleTable.clerkUserId, user.id),
        columns: { timezone: true },
      });
      const timeZone = schedule?.timezone || 'Europe/Lisbon';
      const start = new Date(validInvite.startTime);
      const intl = getIntlLocale(locale);
      const date = new Intl.DateTimeFormat(intl, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        timeZone,
      }).format(start);
      const time = new Intl.DateTimeFormat(intl, {
        hour: '2-digit',
        minute: '2-digit',
        timeZone,
      }).format(start);
      const city = timeZoneCity(timeZone, locale);
      slot = {
        label: t('reservedForYou'),
        date: date.charAt(0).toUpperCase() + date.slice(1),
        time: t('timeIn', { time, city }),
      };
    }

    const card = {
      eyebrow: validInvite ? t('privateInvitation') : t('bookSession'),
      serviceName: localized.name,
      withExpert: t('withExpert', { expert: name }),
      expertName: name,
      verified: profile.isVerified,
      photoUrl: profile.profilePicture || user.imageUrl || null,
      facts: [
        { label: t('durationLabel'), value: t('minutes', { minutes: event.durationInMinutes }) },
        {
          label: t('priceLabel'),
          value: event.price > 0 ? formatPrice(event.price, event.currency, locale) : t('free'),
        },
        { label: t('formatLabel'), value: t('videoCall') },
      ],
      slot,
      cta: t('bookNow'),
      url: displayUrl(`/${username}`),
    };
    return { ...card, version: contentVersion(card) };
  },
);

// -------------------------------------------------------------------- page

export const OG_PAGES = ['home', 'about', 'history', 'trust', 'legal'] as const;
export type OgPageKey = (typeof OG_PAGES)[number];

export function isOgPageKey(value: unknown): value is OgPageKey {
  return typeof value === 'string' && (OG_PAGES as readonly string[]).includes(value);
}

/** Documents with their own card title (the page's own title, without the suffix). */
const PAGE_DOCUMENTS: Partial<Record<OgPageKey, readonly string[]>> = {
  legal: ['terms', 'privacy', 'cookie', 'payment-policies', 'expert-agreement'],
  trust: ['security', 'dpa'],
};

const PAGE_PHOTOS: Partial<Record<OgPageKey, string>> = {
  home: 'Smiling-Women-Photo.jpg',
  about: 'Three-Women-Posing-Photo.jpg',
  history: 'Pregnant-Woman-Flowers.jpg',
};

/** Home card chips: flagship categories (English names, as stored), in this order. */
const HOME_CATEGORIES = ['Pelvic Health', 'Pregnancy & Postpartum', 'Mental Health'];

const PAGE_PATHS: Record<OgPageKey, string> = {
  home: '/',
  about: '/about',
  history: '/history',
  trust: '/trust',
  legal: '/legal',
};

export type PageCardData = {
  eyebrow: string;
  title: string;
  subtitle: string;
  photoFile: string | null;
  chips: string[];
  url: string;
};

export async function getPageCardData(
  key: OgPageKey,
  locale: Locale,
  document?: string | null,
): Promise<PageCardData> {
  const t = await getTranslations({ locale, namespace: 'OgImage.pages' });
  const doc = document && PAGE_DOCUMENTS[key]?.includes(document) ? document : null;

  let title = t(`${key}.title`);
  if (doc && (key === 'legal' || key === 'trust')) {
    const tMeta = await getTranslations({ locale, namespace: 'metadata' });
    // `doc` is checked against PAGE_DOCUMENTS above.
    const docTitle = tMeta(`${key}.documents.${doc}.title` as Parameters<typeof tMeta>[0]);
    title = docTitle.replace(/\s*\|\s*Eleva Care\s*$/i, '');
  }

  let chips: string[] = [];
  if (key === 'home') {
    const categories = await db
      .select()
      .from(CategoryTable)
      .where(and(isNull(CategoryTable.parentId), inArray(CategoryTable.name, HOME_CATEGORIES)))
      .catch(() => [] as CategoryRow[]);
    chips = HOME_CATEGORIES.map((name) => categories.find((category) => category.name === name))
      .map((category) => categoryName(category, locale))
      .filter((name): name is string => Boolean(name));
  }

  return {
    eyebrow: t(`${key}.eyebrow`),
    title,
    subtitle: t(`${key}.subtitle`),
    photoFile: PAGE_PHOTOS[key] ?? null,
    chips,
    url: displayUrl(doc ? `${PAGE_PATHS[key]}/${doc}` : PAGE_PATHS[key]),
  };
}
