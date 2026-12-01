export type SupportedLocale = 'en' | 'pt' | 'es' | 'br';

const SUPPORTED_LOCALES: readonly SupportedLocale[] = ['en', 'pt', 'es', 'br'];

/**
 * Normalize an arbitrary locale string into a `SupportedLocale`. Handles
 * the BCP-47 regional tags we receive from Stripe / Clerk / browser
 * `Accept-Language` headers (e.g. `pt-BR`, `pt_PT`, `es-AR`, `en-US`) and
 * collapses them onto our four supported templates.
 *
 *   - `pt-BR`, `pt_br`, `pt-br` → `'br'` (Brazilian Portuguese has its own
 *     translations and shouldn't silently fall back to European Portuguese)
 *   - `pt-PT`, `pt_pt`, plain `pt` → `'pt'`
 *   - `es-AR`, `es-MX`, plain `es` → `'es'`
 *   - everything else → `'en'`
 *
 * Returns `'en'` when the input is `undefined`, empty, or unknown so that
 * callers don't have to defensively check the result before passing it to
 * a template prop typed as `SupportedLocale`.
 */
export function normalizeLocale(input: string | null | undefined): SupportedLocale {
  if (!input) return 'en';
  const lower = input.trim().toLowerCase();
  if (lower.length === 0) return 'en';

  // Brazilian Portuguese gets its own template — match before stripping
  // the region subtag so it doesn't collapse to `'pt'`.
  if (lower === 'br' || lower === 'pt-br' || lower === 'pt_br') return 'br';

  const primary = lower.split(/[-_]/)[0];
  return (SUPPORTED_LOCALES as readonly string[]).includes(primary)
    ? (primary as SupportedLocale)
    : 'en';
}

/** BCP-47 tag used with `Intl` for each supported email locale. */
export const EMAIL_INTL_LOCALE: Record<SupportedLocale, string> = {
  en: 'en-GB',
  pt: 'pt-PT',
  br: 'pt-BR',
  es: 'es-ES',
};

/**
 * Localize a duration that callers pass either as minutes (`45`) or as an
 * English string (`'45 minutes'`, `'60 min'`). Anything else is returned
 * unchanged so a caller-formatted value is never mangled. Empty in → empty out.
 */
export function formatEmailDuration(
  value: string | number | null | undefined,
  locale: SupportedLocale,
): string {
  if (value === null || value === undefined) return '';
  const raw = String(value).trim();
  if (raw.length === 0) return '';
  const match = raw.match(/^(\d+)\s*(min|mins|minute|minutes|minuto|minutos)?\.?$/i);
  if (!match) return raw;
  const minutes = Number(match[1]);
  if (!Number.isFinite(minutes) || minutes <= 0) return '';
  if (locale === 'en') return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  return `${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}`;
}

/**
 * Format an amount string (`'70.00'`, major units) with its currency in the
 * reader's convention: `70,00 €` (pt/es), `€ 70,00` (br), `€70.00` (en).
 * Returns '' when the amount is missing or zero so the row can be hidden.
 */
export function formatEmailAmount(
  amount: string | null | undefined,
  currency: string | null | undefined,
  locale: SupportedLocale,
): string {
  if (!amount) return '';
  const value = Number(String(amount).replace(',', '.'));
  if (!Number.isFinite(value) || value === 0) return '';
  const code = (currency || 'EUR').toUpperCase();
  try {
    return new Intl.NumberFormat(EMAIL_INTL_LOCALE[locale], {
      style: 'currency',
      currency: code,
    }).format(value);
  } catch {
    return `${code} ${amount}`;
  }
}

/**
 * Neutral stand-ins that callers (or old template defaults) send when the
 * real name is unknown. Templates treat them as "no name" so the copy can
 * say "Hi," instead of "Hi Customer," — and stay in the reader's language.
 */
const PLACEHOLDER_NAMES = new Set([
  'customer',
  'guest',
  'expert',
  'your expert',
  'our expert',
  'new patient',
  'new client',
]);

/** Trimmed real name, or '' when missing or a neutral placeholder. */
export function cleanEmailName(name: string | null | undefined): string {
  const trimmed = (name ?? '').trim();
  return PLACEHOLDER_NAMES.has(trimmed.toLowerCase()) ? '' : trimmed;
}

export interface EmailTheme {
  mode: 'light' | 'dark';
  colors: {
    primary: string;
    secondary: string;
    background: string;
    surface: string;
    text: {
      primary: string;
      secondary: string;
      muted: string;
    };
    border: string;
    success: string;
    warning: string;
    error: string;
  };
}

export const emailThemes: Record<'light' | 'dark', EmailTheme> = {
  light: {
    mode: 'light',
    colors: {
      primary: '#006D77',
      secondary: '#F7F9F9',
      background: '#F7F9F9',
      surface: '#FFFFFF',
      text: {
        primary: '#333333',
        secondary: '#5C5C5C',
        muted: '#707070',
      },
      border: '#E3E5E5',
      success: '#1F7A54',
      warning: '#A65E00',
      error: '#C42347',
    },
  },
  dark: {
    mode: 'dark',
    colors: {
      primary: '#00A8B8',
      secondary: '#1A2F33',
      background: '#0F1419',
      surface: '#1E2832',
      text: {
        primary: '#F7FAFC',
        secondary: '#E2E8F0',
        muted: '#A0AEC0',
      },
      border: '#2D3748',
      success: '#10B981',
      warning: '#F97316',
      error: '#F87171',
    },
  },
};

// Type for email message paths
export type EmailMessagePath =
  | 'notifications.welcome.email'
  | 'notifications.appointmentReminder.email'
  | 'notifications.appointmentCancelled.email'
  | 'notifications.marketplacePaymentReceived.email'
  | 'notifications.marketplacePayoutProcessed.email'
  | 'notifications.expertPayoutSetup.email'
  | 'notifications.newBookingExpert.email'
  | 'notifications.expertOnboardingComplete.email'
  | 'notifications.multibancoBookingPending.email'
  | 'notifications.multibancoPaymentReminder.email';

export interface EmailTranslations {
  [key: string]: unknown;
}

// Load messages function - in a real app this would be dynamic
export async function loadEmailMessages(locale: SupportedLocale): Promise<EmailTranslations> {
  try {
    // Import the appropriate message file
    let messages: EmailTranslations;

    switch (locale) {
      case 'en':
        messages = (await import('../../messages/en.json')).default;
        break;
      case 'pt':
        messages = (await import('../../messages/pt.json')).default;
        break;
      case 'es':
        messages = (await import('../../messages/es.json')).default;
        break;
      case 'br':
        messages = (await import('../../messages/br.json')).default;
        break;
      default:
        messages = (await import('../../messages/en.json')).default;
    }

    return messages;
  } catch {
    console.warn(`Failed to load messages for locale ${locale}, falling back to English`);
    return (await import('../../messages/en.json')).default;
  }
}

// Helper function to get nested message value
export function getEmailMessage(
  messages: EmailTranslations,
  path: string,
  variables?: Record<string, string | number>,
): string {
  const keys = path.split('.');
  let value: unknown = messages;

  for (const key of keys) {
    if (value && typeof value === 'object' && value !== null && key in value) {
      value = (value as Record<string, unknown>)[key];
    } else {
      console.warn(`Email message not found for path: ${path}`);
      return path; // Return path as fallback
    }
  }

  if (typeof value !== 'string') {
    console.warn(`Email message at path ${path} is not a string`);
    return path;
  }

  // Replace variables in the message
  if (variables) {
    return Object.entries(variables).reduce((msg, [key, val]) => {
      return msg.replace(new RegExp(`{${key}}`, 'g'), String(val));
    }, value);
  }

  return value;
}

// Email context interface
export interface EmailContext {
  locale: SupportedLocale;
  theme: EmailTheme;
  messages: EmailTranslations;
}

// Create email context
export async function createEmailContext(
  locale: SupportedLocale = 'en',
  themeMode: 'light' | 'dark' = 'light',
): Promise<EmailContext> {
  const messages = await loadEmailMessages(locale);
  const theme = emailThemes[themeMode];

  return {
    locale,
    theme,
    messages,
  };
}

// Hook-like function for getting translated messages
export function useEmailTranslation(context: EmailContext) {
  return {
    t: (path: string, variables?: Record<string, string | number>) =>
      getEmailMessage(context.messages, path, variables),
    locale: context.locale,
    theme: context.theme,
  };
}

// Common email messages that exist across all templates
export const commonEmailPaths = {
  company: {
    name: 'company.name',
    tagline: 'company.tagline',
    website: 'company.website',
  },
  common: {
    greeting: 'common.greeting',
    thankYou: 'common.thankYou',
    support: 'common.support',
    team: 'common.team',
  },
  cta: {
    viewDetails: 'common.cta.viewDetails',
    learnMore: 'common.cta.learnMore',
    contactSupport: 'common.cta.contactSupport',
  },
} as const;
