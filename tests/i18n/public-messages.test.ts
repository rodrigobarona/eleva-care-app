import fs from 'node:fs';
import path from 'node:path';

/**
 * Public-site namespaces that must exist in every locale with the same keys.
 * (Some older namespaces still miss translations; add them here once fixed.)
 */
const NAMESPACES = ['experts', 'seo', 'OgImage', 'SessionPacks', 'MyPacks', 'BookingPage'];
const FILE_LOCALES = ['en', 'es', 'pt', 'br'];

function keysOf(value: unknown, prefix = ''): string[] {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    keysOf(child, prefix ? `${prefix}.${key}` : key),
  );
}

function read(locale: string): Record<string, unknown> {
  return JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'messages', `${locale}.json`), 'utf8'),
  );
}

describe.each(NAMESPACES)('public messages: %s', (namespace) => {
  it('has the same keys in every locale', () => {
    const english = keysOf(read('en')[namespace]).sort();
    for (const locale of FILE_LOCALES) {
      expect({ locale, keys: keysOf(read(locale)[namespace]).sort() }).toEqual({
        locale,
        keys: english,
      });
    }
  });
});
