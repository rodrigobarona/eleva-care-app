// Mock for next-intl to prevent ESM parsing issues in Jest

interface TranslationValue {
  [key: string]: string | TranslationValue;
}

interface Translations {
  [namespace: string]: TranslationValue;
}

// Define translations for common keys used in tests
const translations: Translations = {
  profilePublish: {
    status: {
      published: 'Profile Published',
      notPublished: 'Profile Not Published',
    },
    publishDialog: {
      title: 'Publish Your Expert Profile',
      description: 'By publishing your profile, you agree to the Practitioner Agreement.',
      termsLabel: 'I agree to the Practitioner Agreement',
      viewAgreement: 'View Agreement',
    },
    unpublishDialog: {
      title: 'Unpublish Your Expert Profile',
      description: 'Your profile will be hidden from clients.',
    },
    incompleteDialog: {
      title: 'Complete All Steps First',
      description: 'Please complete all setup steps before publishing.',
    },
    buttons: {
      publish: 'Publish Profile',
      unpublish: 'Unpublish',
      cancel: 'Cancel',
    },
  },
};

// Real English messages (main file + the private app's areas), so components
// under test render the same text as in the app. The hand-written entries
// above take precedence where tests rely on them.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const fs = require('node:fs') as typeof import('node:fs');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const path = require('node:path') as typeof import('node:path');

function loadEnglishMessages(): TranslationValue {
  const root = path.join(__dirname, '..', '..', 'messages');
  const main = JSON.parse(fs.readFileSync(path.join(root, 'en.json'), 'utf8'));
  const app: TranslationValue = {};
  for (const area of fs.readdirSync(path.join(root, 'app'))) {
    const file = path.join(root, 'app', area, 'en.json');
    if (fs.existsSync(file)) app[area] = JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  return { ...main, app };
}

const englishMessages = loadEnglishMessages();

function lookup(source: unknown, dottedKey: string): unknown {
  return dottedKey.split('.').reduce<unknown>((node, part) => {
    if (node && typeof node === 'object' && part in (node as object)) {
      return (node as Record<string, unknown>)[part];
    }
    return undefined;
  }, source);
}

type Values = Record<string, unknown>;

/** Index of the brace that closes the one at `open`. */
function matchingBrace(text: string, open: number): number {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === '{') depth += 1;
    if (text[index] === '}') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return text.length - 1;
}

/** Minimal ICU: `{name}`, `{n, plural, =0 {..} one {..} other {..}}` (with #), `{x, select, ..}`. */
function format(message: string, values: Values = {}): string {
  let out = '';
  let index = 0;
  while (index < message.length) {
    const char = message[index];
    if (char !== '{') {
      out += char;
      index += 1;
      continue;
    }
    const close = matchingBrace(message, index);
    const body = message.slice(index + 1, close);
    const [name, kind] = body.split(',').map((part) => part.trim());
    if (kind === 'plural' || kind === 'select' || kind === 'selectordinal') {
      const optionsText = body.slice(body.indexOf(',', body.indexOf(',') + 1) + 1);
      const options: Record<string, string> = {};
      let cursor = 0;
      while (cursor < optionsText.length) {
        const braceAt = optionsText.indexOf('{', cursor);
        if (braceAt === -1) break;
        const selector = optionsText.slice(cursor, braceAt).trim();
        const end = matchingBrace(optionsText, braceAt);
        options[selector] = optionsText.slice(braceAt + 1, end);
        cursor = end + 1;
      }
      const value = values[name];
      let chosen: string | undefined;
      if (kind === 'select') {
        chosen = options[String(value)] ?? options.other;
      } else {
        const count = Number(value);
        chosen = options[`=${count}`] ?? (count === 1 ? options.one : undefined) ?? options.other;
      }
      out += format((chosen ?? '').replace(/#/g, String(value)), values);
    } else {
      out += name in values ? String(values[name]) : `{${body}}`;
    }
    index = close + 1;
  }
  return out;
}

// Create a mock translation function that can handle nested keys
const createMockTranslation = (namespace?: string) => {
  const translate = (key: string, values?: Values): string => {
    const fullKey = namespace ? `${namespace}.${key}` : key;
    const handWritten = namespace ? lookup(translations[namespace], key) : undefined;
    const value = handWritten ?? lookup(englishMessages, fullKey);
    return typeof value === 'string' ? format(value, values) : key;
  };
  translate.rich = (key: string, values?: Values) => translate(key, values);
  translate.markup = (key: string, values?: Values) => translate(key, values);
  translate.raw = (key: string) =>
    lookup(englishMessages, namespace ? `${namespace}.${key}` : key) ?? key;
  translate.has = (key: string) =>
    lookup(englishMessages, namespace ? `${namespace}.${key}` : key) !== undefined;
  return translate;
};

export const useTranslations = jest.fn((namespace?: string) => createMockTranslation(namespace));
export const useLocale = jest.fn(() => 'en');
export const useMessages = jest.fn(() => ({}));
export const useNow = jest.fn(() => new Date());
export const useTimeZone = jest.fn(() => 'UTC');

// Default export for compatibility
const mockNextIntl = {
  useTranslations,
  useLocale,
  useMessages,
  useNow,
  useTimeZone,
};

export default mockNextIntl;
