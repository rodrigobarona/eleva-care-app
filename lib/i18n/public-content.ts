/**
 * Helpers for showing expert-written content on the public site: which
 * options to pass to `localizeContent`, `lang` attributes, hreflang and the
 * "Sessions in …" languages. Client-safe (no database access).
 */
import {
  type ContentLocale,
  contentLocaleTag,
  DEFAULT_EXPERT_LANGUAGES,
  isContentLocale,
  resolvedContentLocale,
} from './content';
import { defaultLocale, type Locale, locales } from './routing';

export type ContentOptions = { sourceLocale: string; offered?: readonly string[] };

/** Categories are written in English and translated to every public locale. */
export const CATEGORY_CONTENT_OPTIONS: ContentOptions = { sourceLocale: 'en' };

type ExpertLanguageSettings =
  | {
      contentLocale?: string | null;
      languages?: readonly string[] | null;
    }
  | null
  | undefined;

/** The languages an expert offers (their choice, or the default). */
export function expertLanguages(profile: ExpertLanguageSettings): ContentLocale[] {
  const chosen = (profile?.languages ?? []).filter(isContentLocale);
  return chosen.length > 0 ? chosen : [...DEFAULT_EXPERT_LANGUAGES];
}

/** `localizeContent` options for an expert's profile, services and packs. */
export function expertContentOptions(profile: ExpertLanguageSettings): ContentOptions {
  return {
    sourceLocale: profile?.contentLocale || 'en',
    offered: expertLanguages(profile),
  };
}

/** Content locale of a public route locale (`pt-BR` routes show `br` content). */
export function toContentLocale(locale: string): ContentLocale {
  if (locale === 'pt-BR') return 'br';
  return isContentLocale(locale) ? locale : 'en';
}

/** Route locale for a content locale (`br` content lives under `/pt-BR`). */
export function toRouteLocale(locale: ContentLocale): Locale {
  return locale === 'br' ? 'pt-BR' : locale;
}

/** BCP 47 tag for `<html lang>`: `pt` is European Portuguese. */
export function htmlLangFor(locale: string | null | undefined): string {
  if (!locale || !(locales as readonly string[]).includes(locale)) return defaultLocale;
  return contentLocaleTag(toContentLocale(locale));
}

/**
 * `lang` attribute for a block of expert content: set only when the text ends
 * up in another language than the page (e.g. an English bio on a Spanish page).
 */
export function contentLang(
  translations: unknown,
  field: string,
  locale: string,
  options: ContentOptions,
): string | undefined {
  const resolved = resolvedContentLocale(translations, field, locale, options);
  return resolved === toContentLocale(locale) ? undefined : contentLocaleTag(resolved);
}

/** Languages shown as "Sessions in …": European and Brazilian Portuguese count once. */
export type SessionLanguage = 'en' | 'pt' | 'es';

export function sessionLanguages(languages: readonly string[]): SessionLanguage[] {
  const result: SessionLanguage[] = [];
  for (const language of languages) {
    if (!isContentLocale(language)) continue;
    const code: SessionLanguage = language === 'br' ? 'pt' : language;
    if (!result.includes(code)) result.push(code);
  }
  return result;
}

/** "Portuguese, English and Spanish" in the page's language. */
export function formatLanguageList(names: string[], intlLocale: string): string {
  try {
    return new Intl.ListFormat(intlLocale, { style: 'long', type: 'conjunction' }).format(names);
  } catch {
    return names.join(', ');
  }
}

/**
 * Route locales whose page of this expert is listed in hreflang: the
 * languages they offer (`br` → `pt-BR`), in the site's locale order.
 */
export function expertRouteLocales(languages: readonly string[]): Locale[] {
  const offered = new Set(languages.filter(isContentLocale).map(toRouteLocale));
  return locales.filter((locale) => offered.has(locale));
}

/** Absolute URL of a public path in a locale (`as-needed` prefix: none for English). */
export function localizedUrl(baseUrl: string, locale: Locale, path: string): string {
  const prefix = locale === defaultLocale ? '' : `/${locale}`;
  const suffix = path === '/' ? '' : path;
  return `${baseUrl}${prefix}${suffix}` || baseUrl;
}

/**
 * hreflang alternates for a path: the given locales plus `x-default` (the
 * English URL).
 */
export function languageAlternates(
  baseUrl: string,
  path: string,
  routeLocales: readonly Locale[] = locales,
): Record<string, string> {
  // Route locales are valid hreflang codes (en, es, pt, pt-BR).
  const entries: [string, string][] = routeLocales.map((locale) => [
    locale,
    localizedUrl(baseUrl, locale, path),
  ]);
  entries.push(['x-default', localizedUrl(baseUrl, defaultLocale, path)]);
  return Object.fromEntries(entries);
}
