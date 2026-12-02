import { getIntlLocale } from '@/lib/i18n/utils';
import { formatCurrency } from '@/lib/utils/formatters';

export type EarningsFormatter = {
  money: (amount: number, currency?: string) => string;
  /** A calendar day such as a bank arrival date (stored as UTC midnight). */
  bankDay: (date: Date | string) => string;
  /** A day in the expert's timezone, with year. */
  day: (date: Date | string) => string;
  /** A stored calendar date (YYYY-MM-DD) such as an invoice date: no timezone applies. */
  calendarDay: (date: string) => string;
  /** A session start in the expert's timezone. */
  sessionTime: (date: Date | string) => string;
  /** "November 2026" or "2026". */
  period: (year: number, month: number | null) => string;
};

export function createEarningsFormatter({
  locale,
  timeZone,
  currency,
}: {
  locale: string;
  timeZone: string;
  currency: string;
}): EarningsFormatter {
  const intlLocale = getIntlLocale(locale);
  const bankDay = new Intl.DateTimeFormat(intlLocale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
  const day = new Intl.DateTimeFormat(intlLocale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone,
  });
  const calendarDay = new Intl.DateTimeFormat(intlLocale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const sessionTime = new Intl.DateTimeFormat(intlLocale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  });
  const monthYear = new Intl.DateTimeFormat(intlLocale, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

  return {
    money: (amount, moneyCurrency = currency) => formatCurrency(amount, moneyCurrency, intlLocale),
    bankDay: (date) => bankDay.format(new Date(date)),
    day: (date) => day.format(new Date(date)),
    calendarDay: (date) => calendarDay.format(new Date(`${date}T00:00:00Z`)),
    sessionTime: (date) => sessionTime.format(new Date(date)),
    period: (year, month) =>
      month ? monthYear.format(new Date(Date.UTC(year, month - 1, 1))) : String(year),
  };
}
