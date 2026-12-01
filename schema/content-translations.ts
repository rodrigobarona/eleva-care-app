import {
  CONTENT_LOCALES,
  type ContentTranslations,
  DEFAULT_EXPERT_LANGUAGES,
  type LocaleTranslation,
} from '@/lib/i18n/content';
import { z } from 'zod';

/**
 * Validation and clean-up for the `translations` jsonb of profiles, events,
 * session packs and categories (shape: lib/i18n/content.ts). Shared by the
 * forms (client) and the server actions / routes that save them.
 */

/**
 * `{ pt?: { name?, description?, status? }, br?: …, … }`. Unknown locales and
 * fields are dropped; each field keeps the original's length limit.
 */
export function contentTranslationsSchema<F extends string>(
  fields: readonly F[],
  maxLengths: Partial<Record<F, number>> = {},
): z.ZodType<ContentTranslations<F>> {
  const fieldShape: Record<string, z.ZodTypeAny> = {};
  for (const field of fields) {
    const max = maxLengths[field];
    fieldShape[field] = (max ? z.string().max(max) : z.string()).optional();
  }
  const localeSchema = z.object({
    ...fieldShape,
    status: z.enum(['auto', 'edited']).optional(),
  });
  const localesShape: Record<string, z.ZodTypeAny> = {};
  for (const locale of CONTENT_LOCALES) localesShape[locale] = localeSchema.optional();
  return z.object(localesShape) as unknown as z.ZodType<ContentTranslations<F>>;
}

/** The expert's offered languages: at least one, no repeats. */
export const languagesSchema = z
  .array(z.enum(CONTENT_LOCALES))
  .min(1)
  .transform((languages) => CONTENT_LOCALES.filter((locale) => languages.includes(locale)));

export const contentLocaleSchema = z.enum(CONTENT_LOCALES);

/** Defaults for a profile that hasn't chosen yet. */
export const DEFAULT_CONTENT_LANGUAGES = {
  contentLocale: 'en' as const,
  languages: [...DEFAULT_EXPERT_LANGUAGES],
};

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * What to store: trimmed values, empty fields and languages dropped. A
 * language whose text changed since `previous` (the stored value) is marked
 * 'edited' (written or checked by the expert); unchanged ones keep the status
 * the form sent (the expert can mark an automatic translation as checked),
 * else the stored one.
 */
export function normalizeTranslations<F extends string>(
  incoming: ContentTranslations<F> | undefined,
  fields: readonly F[],
  previous?: unknown,
): ContentTranslations<F> {
  const before = (
    previous && typeof previous === 'object' ? previous : {}
  ) as ContentTranslations<F>;
  const result: ContentTranslations<F> = {};

  for (const locale of CONTENT_LOCALES) {
    const entry = incoming?.[locale];
    if (!entry) continue;
    const stored = before[locale];

    const cleaned: Partial<Record<F, string>> = {};
    for (const field of fields) {
      const value = text(entry[field]);
      if (value) cleaned[field] = value;
    }
    if (Object.keys(cleaned).length === 0) continue;

    const changed = fields.some((field) => (cleaned[field] ?? '') !== text(stored?.[field]));
    const status = changed ? 'edited' : (entry.status ?? stored?.status ?? 'edited');
    result[locale] = { ...cleaned, status } as LocaleTranslation<F>;
  }

  return result;
}
