import { CONTENT_LOCALES, type ContentLocale, isContentLocale } from '@/lib/i18n/content';
import type { Locale } from '@/lib/i18n/routing';

/**
 * Language names in their own language, so anyone can find theirs whatever
 * language the app is in. Client-safe.
 */
export const LANGUAGE_NATIVE_NAMES: Record<ContentLocale, string> = {
  en: 'English',
  pt: 'Português',
  br: 'Português (Brasil)',
  es: 'Español',
};

/** The app's languages in menu order (same as the content languages). */
export const APP_LANGUAGES: readonly ContentLocale[] = CONTENT_LOCALES;

/** `pt-BR` (next-intl locale, cookies) → `br` (content / users.locale). */
export function contentLocaleFromAppLocale(locale: string | null | undefined): ContentLocale {
  if (locale === 'pt-BR') return 'br';
  return isContentLocale(locale) ? locale : 'en';
}

/** `br` → `pt-BR`, the locale next-intl and the ELEVA_LOCALE cookies use. */
export function appLocaleFromContentLocale(locale: ContentLocale): Locale {
  return locale === 'br' ? 'pt-BR' : locale;
}

/**
 * The tabs a translation editor shows: every language other than the one the
 * original is written in (expert content is shown in all of them), in a fixed
 * order.
 */
export function translationLocalesFor(contentLocale: string | null | undefined): ContentLocale[] {
  return CONTENT_LOCALES.filter((locale) => locale !== contentLocale);
}
