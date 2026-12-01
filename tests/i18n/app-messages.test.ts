import { APP_MESSAGE_AREAS } from '@/lib/i18n/app-messages';
import fs from 'node:fs';
import path from 'node:path';

const FILE_LOCALES = ['en', 'es', 'pt', 'br'];
const ROOT = path.join(process.cwd(), 'messages', 'app');

function keysOf(value: unknown, prefix = ''): string[] {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    keysOf(child, prefix ? `${prefix}.${key}` : key),
  );
}

function read(area: string, locale: string) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, area, `${locale}.json`), 'utf8'));
}

describe('private app messages', () => {
  it('has a folder for every area and no unknown folders', () => {
    const folders = fs.readdirSync(ROOT).filter((name) => !name.startsWith('.'));
    expect(folders.sort()).toEqual([...APP_MESSAGE_AREAS].sort());
  });

  describe.each([...APP_MESSAGE_AREAS])('%s', (area) => {
    it('exists in every locale with the same keys as English', () => {
      const english = keysOf(read(area, 'en')).sort();
      for (const locale of FILE_LOCALES) {
        expect({ locale, keys: keysOf(read(area, locale)).sort() }).toEqual({
          locale,
          keys: english,
        });
      }
    });

    it('has no empty strings', () => {
      for (const locale of FILE_LOCALES) {
        const empty = keysOf(read(area, locale)).filter((key) => {
          const value = key
            .split('.')
            .reduce<unknown>(
              (node, part) => (node as Record<string, unknown>)[part],
              read(area, locale),
            );
          return typeof value === 'string' && value.trim() === '';
        });
        expect({ locale, empty }).toEqual({ locale, empty: [] });
      }
    });
  });
});
