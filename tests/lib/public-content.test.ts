import {
  contentLang,
  expertContentOptions,
  expertLanguages,
  expertRouteLocales,
  htmlLangFor,
  languageAlternates,
  sessionLanguages,
  toContentLocale,
} from '@/lib/i18n/public-content';
import { generatePageMetadata } from '@/lib/seo/metadata-utils';

describe('public content helpers', () => {
  it('maps route locales to <html lang> tags', () => {
    expect(htmlLangFor('en')).toBe('en');
    expect(htmlLangFor('es')).toBe('es');
    expect(htmlLangFor('pt')).toBe('pt-PT');
    expect(htmlLangFor('pt-BR')).toBe('pt-BR');
    expect(htmlLangFor(undefined)).toBe('en');
    expect(htmlLangFor('fr')).toBe('en');
  });

  it('maps route locales to content locales', () => {
    expect(toContentLocale('pt-BR')).toBe('br');
    expect(toContentLocale('pt')).toBe('pt');
    expect(toContentLocale('xx')).toBe('en');
  });

  it("uses the expert's languages, or the default ones", () => {
    expect(expertLanguages({ languages: ['en', 'pt', 'br', 'es'] })).toEqual([
      'en',
      'pt',
      'br',
      'es',
    ]);
    expect(expertLanguages({ languages: [] })).toEqual(['en', 'pt']);
    expect(expertLanguages(null)).toEqual(['en', 'pt']);
    expect(expertContentOptions({ contentLocale: 'pt', languages: ['pt'] })).toEqual({
      sourceLocale: 'pt',
      offered: ['pt'],
    });
  });

  it('lists Portuguese once in the session languages', () => {
    expect(sessionLanguages(['pt', 'en', 'br', 'es'])).toEqual(['pt', 'en', 'es']);
    expect(sessionLanguages(['br'])).toEqual(['pt']);
  });

  it('turns offered languages into hreflang route locales', () => {
    expect(expertRouteLocales(['br', 'en'])).toEqual(['en', 'pt-BR']);
    expect(expertRouteLocales(['en', 'pt', 'br', 'es'])).toEqual(['en', 'es', 'pt', 'pt-BR']);
  });

  it('builds hreflang alternates with x-default', () => {
    expect(languageAlternates('https://eleva.care', '/patimota', ['en', 'pt-BR'])).toEqual({
      en: 'https://eleva.care/patimota',
      'pt-BR': 'https://eleva.care/pt-BR/patimota',
      'x-default': 'https://eleva.care/patimota',
    });
    expect(languageAlternates('https://eleva.care', '/', ['pt'])).toEqual({
      pt: 'https://eleva.care/pt',
      'x-default': 'https://eleva.care',
    });
  });

  it('sets lang only when the text is in another language than the page', () => {
    const translations = { pt: { name: 'Consulta' } };
    const options = { sourceLocale: 'en', offered: ['en', 'pt'] };
    // Portuguese page, Portuguese translation: same language.
    expect(contentLang(translations, 'name', 'pt', options)).toBeUndefined();
    // Brazilian page falls back to the European Portuguese text.
    expect(contentLang(translations, 'name', 'pt-BR', options)).toBe('pt-PT');
    // Spanish page, nothing in Spanish: the English original.
    expect(contentLang(translations, 'name', 'es', options)).toBe('en');
    expect(contentLang(translations, 'name', 'en', options)).toBeUndefined();
  });
});

describe('generatePageMetadata', () => {
  const previousUrl = process.env.NEXT_PUBLIC_APP_URL;
  beforeAll(() => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://eleva.care';
  });
  afterAll(() => {
    process.env.NEXT_PUBLIC_APP_URL = previousUrl;
  });

  it("lists only the expert's languages plus x-default", async () => {
    const metadata = await generatePageMetadata({
      locale: 'pt',
      path: '/patimota',
      title: 'Patricia',
      description: 'Bio',
      alternateLocales: ['en', 'pt'],
    });
    expect(metadata.alternates?.canonical).toBe('https://eleva.care/pt/patimota');
    expect(metadata.alternates?.languages).toEqual({
      en: 'https://eleva.care/patimota',
      pt: 'https://eleva.care/pt/patimota',
      'x-default': 'https://eleva.care/patimota',
    });
  });

  it('asks the OG image for labels in the page locale', async () => {
    const metadata = await generatePageMetadata({
      locale: 'es',
      path: '/patimota/consulta',
      title: 'Consulta',
      description: 'Descripción',
      ogImage: { type: 'event', data: { title: 'Consulta', expertName: 'Patricia' } },
    });
    const images = metadata.openGraph?.images as Array<{ url: string; alt: string }>;
    expect(images[0].url).toContain('/api/og/image?');
    expect(images[0].url).toContain('locale=es');
  });
});
