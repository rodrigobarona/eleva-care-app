import { getPrivateLocale, PREFERRED_LOCALE_COOKIE } from '@/lib/i18n/private-locale';

jest.mock('server-only', () => ({}));

const mockCookies = new Map<string, string>();
jest.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      mockCookies.has(name) ? { name, value: mockCookies.get(name) } : undefined,
  }),
}));

describe('getPrivateLocale', () => {
  beforeEach(() => mockCookies.clear());

  it('prefers the language chosen in the expert area', async () => {
    mockCookies.set(PREFERRED_LOCALE_COOKIE, 'pt-BR');
    mockCookies.set('ELEVA_LOCALE', 'es');
    await expect(getPrivateLocale()).resolves.toBe('pt-BR');
  });

  it('falls back to the public site language, then English', async () => {
    mockCookies.set('ELEVA_LOCALE', 'es');
    await expect(getPrivateLocale()).resolves.toBe('es');
    mockCookies.clear();
    await expect(getPrivateLocale()).resolves.toBe('en');
  });

  it('accepts the content code for Brazilian Portuguese and ignores unknown values', async () => {
    mockCookies.set(PREFERRED_LOCALE_COOKIE, 'br');
    await expect(getPrivateLocale()).resolves.toBe('pt-BR');
    mockCookies.set(PREFERRED_LOCALE_COOKIE, 'fr');
    mockCookies.set('ELEVA_LOCALE', 'pt');
    await expect(getPrivateLocale()).resolves.toBe('pt');
  });
});
