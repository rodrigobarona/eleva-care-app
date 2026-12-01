/**
 * Translations of content experts (and admins) write: profiles, services,
 * session packs and categories. Client-safe.
 *
 * The original text stays in its columns (e.g. `events.name`), written in the
 * profile's `content_locale`. Other languages live in a `translations` jsonb
 * column on the same row:
 *
 *   { "pt": { "name": "…", "description": "…", "status": "auto" }, "es": { … } }
 *
 * `status` is private (back office only): 'auto' = translated by Eleva,
 * 'edited' = written or checked by the expert. Clients never see it.
 */

/** The public site's languages (`br` is Brazilian Portuguese). */
export const CONTENT_LOCALES = ['en', 'pt', 'br', 'es'] as const;
export type ContentLocale = (typeof CONTENT_LOCALES)[number];

/** Every expert offers these unless they choose otherwise. */
export const DEFAULT_EXPERT_LANGUAGES: readonly ContentLocale[] = ['en', 'pt'];

export type TranslationStatus = 'auto' | 'edited';

export type LocaleTranslation<F extends string> = Partial<Record<F, string>> & {
  status?: TranslationStatus;
};

export type ContentTranslations<F extends string> = Partial<
  Record<ContentLocale, LocaleTranslation<F>>
>;

export const PROFILE_TRANSLATABLE_FIELDS = ['headline', 'shortBio', 'longBio'] as const;
export const EVENT_TRANSLATABLE_FIELDS = ['name', 'description'] as const;
export const PACK_TRANSLATABLE_FIELDS = ['name', 'description'] as const;
export const CATEGORY_TRANSLATABLE_FIELDS = ['name', 'description'] as const;

export type ProfileTranslatableField = (typeof PROFILE_TRANSLATABLE_FIELDS)[number];
export type EventTranslatableField = (typeof EVENT_TRANSLATABLE_FIELDS)[number];
export type PackTranslatableField = (typeof PACK_TRANSLATABLE_FIELDS)[number];
export type CategoryTranslatableField = (typeof CATEGORY_TRANSLATABLE_FIELDS)[number];

export function isContentLocale(value: unknown): value is ContentLocale {
  return typeof value === 'string' && (CONTENT_LOCALES as readonly string[]).includes(value);
}

/**
 * Locales to try for a visitor, best first. Portuguese variants stand in for
 * each other before English; everything ends with English.
 */
export function contentFallbackChain(locale: string): ContentLocale[] {
  switch (locale) {
    case 'br':
    case 'pt-BR':
      return ['br', 'pt', 'en'];
    case 'pt':
    case 'pt-PT':
      return ['pt', 'br', 'en'];
    case 'es':
      return ['es', 'en'];
    default:
      return ['en'];
  }
}

type Row = Record<string, unknown> & { translations?: unknown };

/**
 * Returns `row` with its translatable `fields` in the visitor's language.
 *
 * - `sourceLocale`: the language the columns are written in (the expert's
 *   profile `content_locale`; 'en' for categories).
 * - `offered`: the expert's languages. Translations for other languages are
 *   ignored (an expert who doesn't offer Spanish shows no Spanish text even if
 *   some is stored). Omit for categories (all languages).
 *
 * Each field falls back on its own: a missing translated description still
 * shows the translated name. Empty strings count as missing.
 */
export function localizeContent<T extends Row, F extends keyof T & string>(
  row: T,
  fields: readonly F[],
  locale: string,
  {
    sourceLocale = 'en',
    offered,
  }: { sourceLocale?: string; offered?: readonly string[] } = {},
): T {
  const translations = (row.translations ?? {}) as ContentTranslations<F>;
  const chain = contentFallbackChain(locale);
  const result: Record<string, unknown> = { ...row };

  for (const field of fields) {
    for (const candidate of chain) {
      if (candidate === sourceLocale) break; // the original is what's already there
      if (offered && !offered.includes(candidate)) continue;
      const value = translations[candidate]?.[field];
      if (typeof value === 'string' && value.trim() !== '') {
        result[field] = value;
        break;
      }
    }
  }
  return result as T;
}

/** The language a field will actually be shown in (for `lang` attributes). */
export function resolvedContentLocale(
  translations: unknown,
  field: string,
  locale: string,
  { sourceLocale = 'en', offered }: { sourceLocale?: string; offered?: readonly string[] } = {},
): ContentLocale {
  const map = (translations ?? {}) as ContentTranslations<string>;
  for (const candidate of contentFallbackChain(locale)) {
    if (candidate === sourceLocale) return candidate;
    if (offered && !offered.includes(candidate)) continue;
    const value = map[candidate]?.[field];
    if (typeof value === 'string' && value.trim() !== '') return candidate;
  }
  return isContentLocale(sourceLocale) ? sourceLocale : 'en';
}

/** BCP 47 tag for a content locale (for `lang` and Intl). */
export function contentLocaleTag(locale: ContentLocale): string {
  return locale === 'br' ? 'pt-BR' : locale === 'pt' ? 'pt-PT' : locale;
}
