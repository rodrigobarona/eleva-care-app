import { db } from '@/drizzle/db';
import { CategoryTable } from '@/drizzle/schema';
import {
  CATEGORY_TRANSLATABLE_FIELDS,
  type CategoryTranslatableField,
  type ContentLocale,
  type ContentTranslations,
} from '@/lib/i18n/content';
import { contentTranslationsSchema, normalizeTranslations } from '@/schema/content-translations';
import 'server-only';

/**
 * Expert categories for the admin page and `/api/admin/categories`. Callers
 * check that the user is an admin first.
 */

export type Category = typeof CategoryTable.$inferSelect;

/** Categories are written in English; these are the other languages. */
export const CATEGORY_TRANSLATION_LOCALES: readonly ContentLocale[] = ['pt', 'br', 'es'];

const categoryTranslationsSchema = contentTranslationsSchema(CATEGORY_TRANSLATABLE_FIELDS);

export async function listCategories(): Promise<Category[]> {
  return db.select().from(CategoryTable);
}

type ParsedTranslations =
  | { ok: true; translations: ContentTranslations<CategoryTranslatableField> | undefined }
  | { ok: false };

/**
 * Reads the `translations` form field (JSON) of the admin category form.
 * Missing → `undefined` (leave the stored ones); English is the original, so
 * an `en` entry is dropped. `previous` is the stored value, to tell which
 * languages were edited.
 */
export function parseCategoryTranslations(
  raw: FormDataEntryValue | null,
  previous?: unknown,
): ParsedTranslations {
  if (raw == null || raw === '') return { ok: true, translations: undefined };
  if (typeof raw !== 'string') return { ok: false };

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false };
  }

  const parsed = categoryTranslationsSchema.safeParse(json);
  if (!parsed.success) return { ok: false };

  const others = { ...parsed.data };
  delete others.en;
  return {
    ok: true,
    translations: normalizeTranslations(others, CATEGORY_TRANSLATABLE_FIELDS, previous),
  };
}
