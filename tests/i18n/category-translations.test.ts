import { parseCategoryTranslations } from '@/server/admin/categories';

jest.mock('server-only', () => ({}));
jest.mock('@/drizzle/db', () => ({ db: {} }));

describe('parseCategoryTranslations', () => {
  it('leaves stored translations alone when none are sent', () => {
    expect(parseCategoryTranslations(null)).toEqual({ ok: true, translations: undefined });
  });

  it('rejects malformed JSON or values', () => {
    expect(parseCategoryTranslations('{')).toEqual({ ok: false });
    expect(parseCategoryTranslations(JSON.stringify({ pt: { name: 5 } }))).toEqual({ ok: false });
  });

  it('drops English (the original) and marks changes as edited', () => {
    const raw = JSON.stringify({
      en: { name: 'Pelvic Health' },
      pt: { name: 'Saúde Pélvica', status: 'auto' },
      es: { name: 'Salud Pélvica', status: 'auto' },
    });
    const previous = { pt: { name: 'Saúde Pélvica', status: 'auto' } };
    expect(parseCategoryTranslations(raw, previous)).toEqual({
      ok: true,
      translations: {
        pt: { name: 'Saúde Pélvica', status: 'auto' },
        es: { name: 'Salud Pélvica', status: 'edited' },
      },
    });
  });
});
