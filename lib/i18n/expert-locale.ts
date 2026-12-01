import { db } from '@/drizzle/db';
import { UserTable } from '@/drizzle/schema';
import { expertEmailLocale } from '@/lib/booking-requests';
import { type ContentLocale, isContentLocale } from '@/lib/i18n/content';
import { toBookingLocale } from '@/lib/utils/locale';
import { eq } from 'drizzle-orm';

/**
 * The language an expert's emails are written in (server only).
 *
 * `users.locale` when the expert chose one; otherwise guessed from their
 * country (PT → pt, BR → br, ES → es, else en). Never the client's language.
 */
export function resolveExpertLocale({
  locale,
  country,
}: {
  locale?: string | null;
  country?: string | null;
}): ContentLocale {
  if (isContentLocale(locale)) return locale;
  // Tolerate a tag like 'pt-BR' should one ever be stored.
  const normalized = toBookingLocale(locale);
  if (normalized) return normalized;
  const fromCountry = expertEmailLocale(country);
  return isContentLocale(fromCountry) ? fromCountry : 'en';
}

/** {@link resolveExpertLocale} for an expert by Clerk id ('en' if not found). */
export async function getExpertLocale(clerkUserId: string): Promise<ContentLocale> {
  const user = await db.query.UserTable.findFirst({
    where: eq(UserTable.clerkUserId, clerkUserId),
    columns: { locale: true, country: true },
  });
  return resolveExpertLocale({ locale: user?.locale, country: user?.country });
}
