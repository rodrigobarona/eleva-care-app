import type { StatusTone } from '@/components/shared/page';
import { getIntlLocale } from '@/lib/i18n/utils';
import { formatCurrency } from '@/lib/utils/formatters';
import type { ClientPackStatus, ClientSessionPayment } from '@/server/clients';
import type { EarningsStatusGroup } from '@/server/earnings';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Dates and money for the client pages, in the expert's schedule timezone.
 * Runs on the server, so the browser shows exactly what was rendered.
 * Months are spelled out so a date can't be misread across locales.
 */
export function createClientFormatter({
  locale,
  timeZone,
  now = new Date(),
}: {
  locale: string;
  timeZone: string;
  now?: Date;
}) {
  const intlLocale = getIntlLocale(locale);
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(intlLocale, { ...options, timeZone });

  const day = format({ day: 'numeric', month: 'short', year: 'numeric' });
  const dateTime = format({
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  const dateTimeWithYear = format({
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const longDay = format({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const dayHeading = format({ weekday: 'long', day: 'numeric', month: 'long' });
  const shortDay = format({ weekday: 'short', day: 'numeric', month: 'short' });
  const monthName = format({ month: 'long' });
  const hour = new Intl.DateTimeFormat('en-GB', { timeZone, hour: 'numeric', hourCycle: 'h23' });
  const time = format({ hour: '2-digit', minute: '2-digit' });
  const weekday = format({ weekday: 'short' });
  const dayOfMonth = format({ day: 'numeric' });
  const month = format({ month: 'short' });
  const year = format({ year: 'numeric' });
  // en-CA gives YYYY-MM-DD: the calendar day in the expert's timezone.
  const calendarDay = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const relative = new Intl.RelativeTimeFormat(intlLocale, { numeric: 'auto' });
  const dayNumber = (date: Date) => Date.parse(calendarDay.format(date)) / DAY_MS;
  const thisYear = year.format(now);

  return {
    money: (amount: number, currency: string) => formatCurrency(amount, currency, intlLocale),
    /** "3 Dec 2025" */
    day: (date: Date) => day.format(date),
    /**
     * "2025-12-03": the day in the expert's timezone, written so that no
     * language can read it as another date. For text pasted into invoices.
     */
    isoDay: (date: Date) => calendarDay.format(date),
    /** "Tue, 3 Dec, 10:00", with the year when it isn't this year. */
    dateTime: (date: Date) =>
      (year.format(date) === thisYear ? dateTime : dateTimeWithYear).format(date),
    /** "Tuesday, 3 December 2025" */
    longDay: (date: Date) => longDay.format(date),
    /** "Monday, 1 December" */
    dayHeading: (date: Date) => dayHeading.format(date),
    /** "Wed, 3 Dec" */
    shortDay: (date: Date) => shortDay.format(date),
    /** "December" */
    monthName: (date: Date) => monthName.format(date),
    /** Hour of the day (0–23) in the timezone. */
    hourOf: (date: Date) => Number(hour.format(date)),
    /** Calendar days from today to `date` in the timezone (0 today, 1 tomorrow). */
    dayDiff: (date: Date) => dayNumber(date) - dayNumber(now),
    /** "10:00" */
    time: (date: Date) => time.format(date),
    /** Parts for a calendar-style date block. */
    dateBlock: (date: Date) => ({
      weekday: weekday.format(date),
      day: dayOfMonth.format(date),
      month: month.format(date),
      year: year.format(date),
    }),
    /** "today", "tomorrow", "in 3 days", "2 days ago"; null beyond a month. */
    relativeDay: (date: Date) => {
      const days = dayNumber(date) - dayNumber(now);
      return Math.abs(days) > 30 ? null : relative.format(days, 'day');
    },
  };
}

export type ClientFormatter = ReturnType<typeof createClientFormatter>;

/** "Inês Silva" → "IS"; falls back to the first letter of an email. */
export function initialsOf(name: string) {
  const words = name
    .replace(/@.*/, '')
    .split(/[\s._-]+/)
    .filter(Boolean);
  const letters =
    words.length > 1 ? `${words[0][0]}${words.at(-1)![0]}` : (words[0]?.slice(0, 2) ?? '?');
  return letters.toUpperCase();
}

/** Badge tones for how a session was paid (labels in `app.bookings.card.payment` / `app.clients.payment`). */
export const PAYMENT_TONES: Record<ClientSessionPayment, StatusTone> = {
  paid: 'success',
  awaiting_payment: 'warning',
  refunded: 'neutral',
  failed: 'danger',
  free: 'neutral',
  cancelled: 'neutral',
};

/** Badge tones for where a session's money is, as on the earnings page. */
export const EARNINGS_STATUS_TONES: Record<EarningsStatusGroup, StatusTone> = {
  awaiting_payment: 'warning',
  scheduled: 'neutral',
  available: 'info',
  on_the_way: 'info',
  paid_out: 'success',
  refunded: 'neutral',
  issue: 'danger',
  sale: 'info',
};

export const PACK_STATUS_TONES: Record<ClientPackStatus, StatusTone> = {
  active: 'info',
  used_up: 'neutral',
  expired: 'neutral',
  cancelled: 'neutral',
};
