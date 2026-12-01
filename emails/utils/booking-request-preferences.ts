import { EMAIL_INTL_LOCALE, type SupportedLocale } from '@/emails/utils/i18n';

/**
 * Labels for the "booking request" emails (emails/booking-requests/): the
 * days of the week and times of day a client prefers, as keys from the
 * request form, turned into one readable line in the reader's language.
 */

export const BOOKING_REQUEST_DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export const BOOKING_REQUEST_TIME_KEYS = ['morning', 'afternoon', 'evening'] as const;

export type BookingRequestDayKey = (typeof BOOKING_REQUEST_DAY_KEYS)[number];
export type BookingRequestTimeKey = (typeof BOOKING_REQUEST_TIME_KEYS)[number];

const DAY_LABELS: Record<SupportedLocale, Record<BookingRequestDayKey, string>> = {
  en: {
    mon: 'Monday',
    tue: 'Tuesday',
    wed: 'Wednesday',
    thu: 'Thursday',
    fri: 'Friday',
    sat: 'Saturday',
    sun: 'Sunday',
  },
  pt: {
    mon: 'segunda-feira',
    tue: 'terça-feira',
    wed: 'quarta-feira',
    thu: 'quinta-feira',
    fri: 'sexta-feira',
    sat: 'sábado',
    sun: 'domingo',
  },
  br: {
    mon: 'segunda-feira',
    tue: 'terça-feira',
    wed: 'quarta-feira',
    thu: 'quinta-feira',
    fri: 'sexta-feira',
    sat: 'sábado',
    sun: 'domingo',
  },
  es: {
    mon: 'lunes',
    tue: 'martes',
    wed: 'miércoles',
    thu: 'jueves',
    fri: 'viernes',
    sat: 'sábado',
    sun: 'domingo',
  },
};

const TIME_LABELS: Record<SupportedLocale, Record<BookingRequestTimeKey, string>> = {
  en: { morning: 'morning', afternoon: 'afternoon', evening: 'evening' },
  pt: { morning: 'manhã', afternoon: 'tarde', evening: 'noite' },
  br: { morning: 'manhã', afternoon: 'tarde', evening: 'noite' },
  es: { morning: 'mañana', afternoon: 'tarde', evening: 'noche' },
};

/** "a, b and c" in the reader's language, first letter capitalized. */
function joinLabels(labels: string[], locale: SupportedLocale): string {
  if (labels.length === 0) return '';
  let joined: string;
  try {
    joined = new Intl.ListFormat(EMAIL_INTL_LOCALE[locale], {
      style: 'long',
      type: 'conjunction',
    }).format(labels);
  } catch {
    joined = labels.join(', ');
  }
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

/**
 * Preferred days, in week order (Monday first), e.g. "Monday, Wednesday and
 * Friday" / "Segunda-feira, quarta-feira e sexta-feira". Unknown keys are
 * ignored; '' when none are left, so the row can be hidden.
 */
export function formatPreferredDays(
  keys: readonly string[] | null | undefined,
  locale: SupportedLocale,
): string {
  const wanted = new Set((keys ?? []).map((key) => key.trim().toLowerCase()));
  const labels = BOOKING_REQUEST_DAY_KEYS.filter((key) => wanted.has(key)).map(
    (key) => DAY_LABELS[locale][key],
  );
  return joinLabels(labels, locale);
}

/**
 * Preferred times of day, in day order, e.g. "Morning and evening" /
 * "Manhã e noite". Unknown keys are ignored; '' when none are left.
 */
export function formatPreferredTimes(
  keys: readonly string[] | null | undefined,
  locale: SupportedLocale,
): string {
  const wanted = new Set((keys ?? []).map((key) => key.trim().toLowerCase()));
  const labels = BOOKING_REQUEST_TIME_KEYS.filter((key) => wanted.has(key)).map(
    (key) => TIME_LABELS[locale][key],
  );
  return joinLabels(labels, locale);
}
