import { db } from '@/drizzle/db';
import { EventTable, ProfileTable, SessionPackTable } from '@/drizzle/schema';
import {
  EVENT_TRANSLATABLE_FIELDS,
  localizeContent,
  PACK_TRANSLATABLE_FIELDS,
} from '@/lib/i18n/content';
import { bookingLocaleOrEnglish } from '@/lib/utils/locale';
import { eq } from 'drizzle-orm';

/**
 * Expert-written names (services, packs) in a reader's language, for emails
 * and Stripe Checkout (server only). Originals live in the columns, written in
 * the expert profile's `contentLocale`; see lib/i18n/content.ts.
 *
 * A lookup failure is logged and the original text is used: an email in the
 * expert's own wording beats no email at all.
 */

export type ExpertContentOptions = {
  sourceLocale: string;
  offered?: readonly string[];
};

/** The expert's content language and offered languages (defaults when no profile). */
export async function getExpertContentOptions(clerkUserId: string): Promise<ExpertContentOptions> {
  try {
    const profile = await db.query.ProfileTable.findFirst({
      where: eq(ProfileTable.clerkUserId, clerkUserId),
      columns: { contentLocale: true, languages: true },
    });
    return profile
      ? { sourceLocale: profile.contentLocale, offered: profile.languages }
      : { sourceLocale: 'en' };
  } catch (error) {
    // Never lose an email or a checkout over a translation lookup: originals.
    console.error('[localized-content] Could not load the expert profile; using originals', {
      clerkUserId,
      error: error instanceof Error ? error.message : error,
    });
    return { sourceLocale: 'en' };
  }
}

type TranslatableRow = { name: string; description?: string | null; translations?: unknown };

/** Localizes name + description of an already-loaded event or pack row. */
export function localizeNamed<T extends TranslatableRow>(
  row: T,
  locale: string | null | undefined,
  options: ExpertContentOptions,
): { name: string; description: string | null } {
  const localized = localizeContent(
    {
      name: row.name,
      description: row.description ?? null,
      translations: row.translations ?? {},
    },
    EVENT_TRANSLATABLE_FIELDS,
    locale || 'en',
    options,
  );
  return { name: localized.name, description: localized.description };
}

/**
 * The event's name for the Google Calendar invite, which is always English
 * (product decision): the English translation even when the expert doesn't
 * offer English publicly, else the original.
 */
export async function inviteEventName(event: {
  name: string;
  translations?: unknown;
  clerkUserId: string;
}): Promise<string> {
  const { sourceLocale } = await getExpertContentOptions(event.clerkUserId);
  return localizeNamed(event, 'en', { sourceLocale }).name;
}

/**
 * An event row's name in `locale`, loading the expert's content options.
 * Pass rows that include `translations` and `clerkUserId`.
 */
export async function localizeEventName(
  event: { name: string; translations?: unknown; clerkUserId: string },
  locale: string | null | undefined,
): Promise<string> {
  try {
    const options = await getExpertContentOptions(event.clerkUserId);
    return localizeNamed(event, locale, options).name;
  } catch (error) {
    console.error('[localized-content] Could not localize event name; using the original', {
      clerkUserId: event.clerkUserId,
      locale,
      error: error instanceof Error ? error.message : error,
    });
    return event.name;
  }
}

/** An event's name and description in `locale`, or null when the event doesn't exist. */
export async function getLocalizedEvent(
  eventId: string,
  locale: string | null | undefined,
): Promise<{ name: string; description: string | null; original: string } | null> {
  const event = await db.query.EventTable.findFirst({
    where: eq(EventTable.id, eventId),
    columns: { name: true, description: true, translations: true, clerkUserId: true },
  });
  if (!event) return null;
  try {
    const options = await getExpertContentOptions(event.clerkUserId);
    return { ...localizeNamed(event, locale, options), original: event.name };
  } catch (error) {
    console.error('[localized-content] Could not localize event; using the original', {
      eventId,
      locale,
      error: error instanceof Error ? error.message : error,
    });
    return { name: event.name, description: event.description, original: event.name };
  }
}

/** Shortcut: an event's name in `locale` (`fallback` when the event is gone). */
export async function getLocalizedEventName(
  eventId: string,
  locale: string | null | undefined,
  fallback: string,
): Promise<string> {
  try {
    return (await getLocalizedEvent(eventId, locale))?.name ?? fallback;
  } catch (error) {
    console.error('[localized-content] Could not load event for its name', {
      eventId,
      error: error instanceof Error ? error.message : error,
    });
    return fallback;
  }
}

/**
 * A pack's name/description and its event's name in `locale`, or null when
 * the pack doesn't exist.
 */
export async function getLocalizedPack(
  packId: string,
  locale: string | null | undefined,
): Promise<{
  packName: string;
  packDescription: string | null;
  eventName: string;
} | null> {
  const pack = await db.query.SessionPackTable.findFirst({
    where: eq(SessionPackTable.id, packId),
    columns: { name: true, description: true, translations: true, clerkUserId: true },
    with: { event: { columns: { name: true, description: true, translations: true } } },
  });
  if (!pack) return null;
  let options: ExpertContentOptions;
  try {
    options = await getExpertContentOptions(pack.clerkUserId);
  } catch (error) {
    console.error('[localized-content] Could not load the expert profile; using originals', {
      packId,
      error: error instanceof Error ? error.message : error,
    });
    return {
      packName: pack.name,
      packDescription: pack.description,
      eventName: pack.event?.name ?? '',
    };
  }
  const localizedPack = localizeContent(
    { name: pack.name, description: pack.description, translations: pack.translations },
    PACK_TRANSLATABLE_FIELDS,
    locale || 'en',
    options,
  );
  return {
    packName: localizedPack.name,
    packDescription: localizedPack.description,
    eventName: pack.event ? localizeNamed(pack.event, locale, options).name : '',
  };
}

/** The Checkout line item's description, in the buyer's language. */
export function packLineItemDescription(
  locale: string,
  {
    sessionsCount,
    eventName,
    expertName,
  }: { sessionsCount: number; eventName: string; expertName: string },
): string {
  switch (bookingLocaleOrEnglish(locale)) {
    case 'pt':
    case 'br':
      return `${sessionsCount} sessões de ${eventName} com ${expertName}`;
    case 'es':
      return `${sessionsCount} sesiones de ${eventName} con ${expertName}`;
    default:
      return `${sessionsCount} sessions of ${eventName} with ${expertName}`;
  }
}
