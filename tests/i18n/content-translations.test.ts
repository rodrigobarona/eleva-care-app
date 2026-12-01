import { EVENT_TRANSLATABLE_FIELDS } from '@/lib/i18n/content';
import {
  contentTranslationsSchema,
  languagesSchema,
  normalizeTranslations,
} from '@/schema/content-translations';
import { profileTranslationsSchema } from '@/schema/profile';

describe('contentTranslationsSchema', () => {
  const schema = contentTranslationsSchema(EVENT_TRANSLATABLE_FIELDS, { name: 10 });

  it('keeps known languages and fields, drops the rest', () => {
    const parsed = schema.parse({
      pt: { name: 'Consulta', description: 'Uma', status: 'auto', price: 1 },
      fr: { name: 'Séance' },
    });
    expect(parsed).toEqual({ pt: { name: 'Consulta', description: 'Uma', status: 'auto' } });
  });

  it('applies the original field limits', () => {
    expect(schema.safeParse({ es: { name: 'x'.repeat(11) } }).success).toBe(false);
    expect(profileTranslationsSchema.safeParse({ pt: { shortBio: 'x'.repeat(161) } }).success).toBe(
      false,
    );
    expect(profileTranslationsSchema.safeParse({ pt: { shortBio: 'x'.repeat(160) } }).success).toBe(
      true,
    );
  });

  it('rejects an unknown status', () => {
    expect(schema.safeParse({ pt: { name: 'a', status: 'verified' } }).success).toBe(false);
  });
});

describe('languagesSchema', () => {
  it('needs at least one language and orders them without repeats', () => {
    expect(languagesSchema.safeParse([]).success).toBe(false);
    expect(languagesSchema.safeParse(['fr']).success).toBe(false);
    expect(languagesSchema.parse(['es', 'en', 'es'])).toEqual(['en', 'es']);
  });
});

describe('normalizeTranslations', () => {
  const fields = EVENT_TRANSLATABLE_FIELDS;

  it('trims values and drops empty fields and languages', () => {
    expect(
      normalizeTranslations(
        { pt: { name: '  Consulta ', description: '   ' }, es: { name: '' } },
        fields,
      ),
    ).toEqual({ pt: { name: 'Consulta', status: 'edited' } });
  });

  it('marks changed text as edited, whatever status was sent', () => {
    expect(
      normalizeTranslations({ pt: { name: 'Nova', status: 'auto' } }, fields, {
        pt: { name: 'Antiga', status: 'auto' },
      }),
    ).toEqual({ pt: { name: 'Nova', status: 'edited' } });
  });

  it('keeps an automatic translation automatic until it is changed or checked', () => {
    const stored = { pt: { name: 'Consulta', status: 'auto' as const } };
    expect(normalizeTranslations({ pt: { name: 'Consulta' } }, fields, stored)).toEqual(stored);
    expect(
      normalizeTranslations({ pt: { name: 'Consulta', status: 'edited' } }, fields, stored),
    ).toEqual({ pt: { name: 'Consulta', status: 'edited' } });
  });

  it('removes a language the expert emptied', () => {
    expect(
      normalizeTranslations({ pt: { name: '' } }, fields, { pt: { name: 'Consulta' } }),
    ).toEqual({});
  });
});
