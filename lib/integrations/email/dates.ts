import { formatInTimeZone } from 'date-fns-tz';
import { enUS, es, type Locale, pt, ptBR } from 'date-fns/locale';

/**
 * Dates for emails, in the reader's time zone and language.
 *
 * Note: date-fns-tz `format(date, pattern, { timeZone })` does NOT convert
 * the time (the option only feeds time-zone tokens), which is how Multibanco
 * emails showed UTC times; `formatInTimeZone` converts.
 */

function dateFnsLocale(locale: string | null | undefined): Locale {
  const value = (locale ?? 'en').toLowerCase().replace('_', '-');
  if (value === 'br' || value === 'pt-br') return ptBR;
  if (value.startsWith('pt')) return pt;
  if (value.startsWith('es')) return es;
  return enUS;
}

function validTimeZone(timeZone: string | null | undefined) {
  if (!timeZone) return 'Europe/Lisbon';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return timeZone;
  } catch {
    return 'Europe/Lisbon';
  }
}

/** "Tuesday, December 2nd, 2026", "10:00 AM" and "Dec 2nd, 2026, 10:00 AM" (localized). */
export function emailDateParts(
  date: Date,
  timeZone: string | null | undefined,
  locale: string | null | undefined,
) {
  const zone = validTimeZone(timeZone);
  const options = { locale: dateFnsLocale(locale) };
  return {
    date: formatInTimeZone(date, zone, 'PPPP', options),
    time: formatInTimeZone(date, zone, 'p', options),
    dateTime: formatInTimeZone(date, zone, 'PPP p', options),
    timeZone: zone,
  };
}
