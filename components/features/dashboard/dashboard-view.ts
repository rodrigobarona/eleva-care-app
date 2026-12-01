import type { ClientFormatter } from '@/components/features/clients/client-format';
import type { EarningsFormatter } from '@/components/features/earnings/earnings-format';
import { BOOKING_REQUEST_DAYS, BOOKING_REQUEST_TIMES } from '@/lib/booking-requests';
import { getIntlLocale } from '@/lib/i18n/utils';
import type { AgendaItem, ExpertAgenda, MonthEarnings } from '@/server/dashboard';
import type { OpenBookingRequest, OpenSlots } from '@/server/dashboard-insights';
import { formatInTimeZone } from 'date-fns-tz';
import type { getTranslations } from 'next-intl/server';

import type { BookingRequestView } from './BookingRequestsCard';
import type { AgendaItemView, AgendaView, MonthView } from './ExpertDashboard';
import type { OpenSlotsView } from './OpenSlotsCard';

/** Turns dashboard data into display strings (on the server, in the expert's timezone). */

export type DashboardTranslator = Awaited<ReturnType<typeof getTranslations<'app.dashboard'>>>;

export function greetingFor(hour: number, firstName: string | null, t: DashboardTranslator) {
  const part = hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening';
  return firstName ? t(`greeting.${part}Name`, { name: firstName }) : t(`greeting.${part}`);
}

function startsIn(start: Date, now: Date, t: DashboardTranslator) {
  const minutes = Math.max(1, Math.ceil((start.getTime() - now.getTime()) / 60_000));
  if (minutes < 60) return t('agenda.inMinutes', { minutes });
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours < 3 && rest
    ? t('agenda.inHoursMinutes', { hours, minutes: rest })
    : t('agenda.inHours', { hours });
}

function itemNote(item: AgendaItem, t: DashboardTranslator) {
  if (item.kind === 'reservation') return t('agenda.multibancoPending');
  if (item.payment === 'awaiting_payment') return t('agenda.awaitingPayment');
  return null;
}

function toItemView(
  item: AgendaItem,
  { format, t }: { format: ClientFormatter; t: DashboardTranslator },
  state: AgendaItemView['state'],
  now: Date,
): AgendaItemView {
  return {
    id: item.id,
    kind: item.kind,
    startTime: item.startTime,
    startLabel: format.time(item.startTime),
    endLabel: format.time(item.endTime),
    state,
    startsIn: state === 'next' ? startsIn(item.startTime, now, t) : null,
    serviceName: item.serviceName,
    clientName: item.clientName,
    clientEmail: item.clientEmail,
    clientHref: `/appointments/patients/${item.clientId}`,
    meetingUrl: item.meetingUrl,
    note: itemNote(item, t),
  };
}

export function buildAgendaView(
  agenda: ExpertAgenda,
  format: ClientFormatter,
  now: Date,
  t: DashboardTranslator,
) {
  const helpers = { format, t };
  const nextIndex = agenda.today.findIndex((item) => item.startTime > now);
  const today = agenda.today.map((item, index) => {
    const state: AgendaItemView['state'] =
      item.endTime <= now
        ? 'done'
        : item.startTime <= now
          ? 'now'
          : index === nextIndex
            ? 'next'
            : 'later';
    return toItemView(item, helpers, state, now);
  });

  const days = new Map<string, AgendaItemView[]>();
  for (const item of agenda.upcoming) {
    const label =
      format.dayDiff(item.startTime) === 1 ? t('agenda.tomorrow') : format.shortDay(item.startTime);
    const list = days.get(label) ?? [];
    list.push(toItemView(item, helpers, 'later', now));
    days.set(label, list);
  }

  const view: AgendaView = {
    today,
    upcomingDays: [...days].map(([label, items]) => ({ label, items })),
    later: agenda.later
      ? {
          ...toItemView(agenda.later, helpers, 'later', now),
          dayLabel: format.shortDay(agenda.later.startTime),
        }
      : null,
  };
  return view;
}

/** "dezembro" → "Dezembro" (some languages write month names in lowercase). */
function capitalize(value: string) {
  return value.charAt(0).toLocaleUpperCase() + value.slice(1);
}

export function buildMonthView(
  data: MonthEarnings,
  format: ClientFormatter,
  earningsFormat: EarningsFormatter,
  t: DashboardTranslator,
): MonthView {
  const { summary, previous, nextPayment } = data;
  const money = (amount: number) => format.money(amount, summary.currency);
  // The 15th avoids any timezone edge when naming the month.
  const monthName = capitalize(format.monthName(new Date(Date.UTC(data.year, data.month - 1, 15))));
  const previousName = capitalize(
    format.monthName(new Date(Date.UTC(previous.year, previous.month - 1, 15))),
  );
  const notInBank = summary.scheduledAmount + summary.availableAmount + summary.onTheWayAmount;

  let nextPayout: MonthView['nextPayout'] = null;
  if (nextPayment) {
    const day = nextPayment.bankBy ? earningsFormat.bankDay(nextPayment.bankBy) : null;
    nextPayout = {
      amount: format.money(nextPayment.amount, nextPayment.currency),
      when:
        nextPayment.kind === 'on_the_way'
          ? day
            ? t('month.arrives', { date: day })
            : t('month.onItsWay')
          : day
            ? t('month.expected', { date: day })
            : t('month.dateToConfirm'),
    };
  }

  return {
    monthName,
    youEarned: money(summary.netAmount),
    sessions: summary.totalSessions,
    packSales: summary.totalPackSales,
    previousLabel: t('month.previous', {
      month: previousName,
      amount: format.money(previous.summary.netAmount, previous.summary.currency),
    }),
    onItsWay: notInBank > 0 ? money(notInBank) : null,
    nextPayout,
  };
}

/* ---------- Open slots ---------- */

const SLOT_DAYS_SHOWN = 4;
const SLOTS_PER_DAY_SHOWN = 4;

/**
 * Groups open times by day (expert's timezone) for the open-slots card. Each
 * time links to the booking page on that time, at the details step.
 */
export function buildOpenSlotsView(
  data: OpenSlots,
  format: ClientFormatter,
  {
    bookingUrl,
    timeZone,
    windowDays,
  }: { bookingUrl: string; timeZone: string; windowDays: number },
): OpenSlotsView {
  const byDay = new Map<string, Date[]>();
  for (const slot of data.slots) {
    const key = formatInTimeZone(slot, timeZone, 'yyyy-MM-dd');
    byDay.set(key, [...(byDay.get(key) ?? []), slot]);
  }
  const days = [...byDay.entries()].slice(0, SLOT_DAYS_SHOWN).map(([dayKey, slots]) => ({
    label: format.shortDay(slots[0]),
    slots: slots.slice(0, SLOTS_PER_DAY_SHOWN).map((slot) => {
      const params = new URLSearchParams({ s: '2', d: dayKey, t: slot.toISOString() });
      return {
        iso: slot.toISOString(),
        label: format.time(slot),
        fullLabel: format.dateTime(slot),
        url: `${bookingUrl}?${params.toString()}`,
      };
    }),
    more: Math.max(slots.length - SLOTS_PER_DAY_SHOWN, 0),
  }));
  return {
    serviceName: data.event.name,
    days,
    openDays: byDay.size,
    windowDays,
    nextOpening: data.nextOpening ? format.shortDay(data.nextOpening) : null,
  };
}

/* ---------- Booking requests ---------- */

/** Requests for the dashboard card: translated preferences, relative age. */
export function buildBookingRequestViews(
  requests: OpenBookingRequest[],
  format: ClientFormatter,
  { locale, expertTimeZone, t }: { locale: string; expertTimeZone: string; t: DashboardTranslator },
): BookingRequestView[] {
  const weekday = new Intl.DateTimeFormat(getIntlLocale(locale), { weekday: 'short' });
  // 2024-01-01 was a Monday.
  const dayLabel = (index: number) => weekday.format(new Date(Date.UTC(2024, 0, 1 + index, 12)));
  return requests.map((request) => ({
    id: request.id,
    clientName: request.guestName,
    clientEmail: request.guestEmail,
    clientPhone: request.guestPhone,
    serviceName: request.event.name,
    days: BOOKING_REQUEST_DAYS.flatMap((day, index) =>
      request.preferredDays.includes(day) ? [dayLabel(index)] : [],
    ),
    times: BOOKING_REQUEST_TIMES.flatMap((time) =>
      request.preferredTimes.includes(time) ? [t(`requests.timeOptions.${time}`)] : [],
    ),
    notes: request.notes,
    received: format.relativeDay(request.createdAt) ?? format.day(request.createdAt),
    clientTimezone:
      request.timezone && request.timezone !== expertTimeZone ? request.timezone : null,
  }));
}
