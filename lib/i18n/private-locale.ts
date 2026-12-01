import { appLocaleFromContentLocale } from '@/components/features/i18n/languages';
import { getCachedUserById } from '@/lib/cache/clerk-cache';
import { isContentLocale } from '@/lib/i18n/content';
import { defaultLocale, type Locale, locales } from '@/lib/i18n/routing';
import { auth } from '@clerk/nextjs/server';
import { cookies } from 'next/headers';
import 'server-only';

/**
 * The language the signed-in user chose for the expert area (Account →
 * Personal information, or the user menu). Set by `setPreferredLocale`; the
 * public site never touches it.
 */
export const PREFERRED_LOCALE_COOKIE = 'ELEVA_LOCALE_PREF';

/** The public site's language cookie (rewritten on every public visit). */
const SITE_LOCALE_COOKIE = 'ELEVA_LOCALE';

function asLocale(value: string | undefined): Locale | null {
  if (!value) return null;
  if (locales.includes(value as Locale)) return value as Locale;
  // Also accept the content code (`br`) in case a cookie was written with it.
  return isContentLocale(value) ? appLocaleFromContentLocale(value) : null;
}

/**
 * The private app's locale: the choice saved on the user's account (Clerk
 * `unsafeMetadata.locale`, Redis-cached), so every device follows the latest
 * choice and matches the language of their emails; else this device's choice
 * cookie (`ELEVA_LOCALE_PREF`, e.g. when Clerk can't be reached); else the
 * language they last used on the public site (`ELEVA_LOCALE`); else English.
 * Every private page and the private layout use it, so they always agree.
 */
export async function getPrivateLocale(): Promise<Locale> {
  const saved = await savedAccountLocale();
  if (saved) return saved;

  const store = await cookies();
  return (
    asLocale(store.get(PREFERRED_LOCALE_COOKIE)?.value) ??
    asLocale(store.get(SITE_LOCALE_COOKIE)?.value) ??
    defaultLocale
  );
}

async function savedAccountLocale(): Promise<Locale | null> {
  try {
    const { userId } = await auth();
    if (!userId) return null;
    const user = await getCachedUserById(userId);
    const value = (user?.unsafeMetadata as { locale?: unknown } | undefined)?.locale;
    return typeof value === 'string' ? asLocale(value) : null;
  } catch {
    return null;
  }
}
