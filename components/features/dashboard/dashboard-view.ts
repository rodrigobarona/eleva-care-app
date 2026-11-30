import type { ClientFormatter } from '@/components/features/clients/client-format';
import type { EarningsFormatter } from '@/components/features/earnings/earnings-format';
import type { AgendaItem, ExpertAgenda, MonthEarnings } from '@/server/dashboard';

import type { AgendaItemView, AgendaView, MonthView } from './ExpertDashboard';

/** Turns dashboard data into display strings (on the server, in the expert's timezone). */

export function greetingFor(hour: number, firstName: string | null) {
  const part = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  return firstName ? `${part}, ${firstName}` : part;
}

function startsIn(start: Date, now: Date) {
  const minutes = Math.max(1, Math.ceil((start.getTime() - now.getTime()) / 60_000));
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours < 3 && rest ? `in ${hours} h ${rest} min` : `in ${hours} h`;
}

function itemNote(item: AgendaItem) {
  if (item.kind === 'reservation') return 'Multibanco payment pending';
  if (item.payment === 'awaiting_payment') return 'Awaiting payment';
  return null;
}

function toItemView(
  item: AgendaItem,
  format: ClientFormatter,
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
    startsIn: state === 'next' ? startsIn(item.startTime, now) : null,
    serviceName: item.serviceName,
    clientName: item.clientName,
    clientEmail: item.clientEmail,
    clientHref: `/appointments/patients/${item.clientId}`,
    meetingUrl: item.meetingUrl,
    note: itemNote(item),
  };
}

export function buildAgendaView(agenda: ExpertAgenda, format: ClientFormatter, now: Date) {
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
    return toItemView(item, format, state, now);
  });

  const days = new Map<string, AgendaItemView[]>();
  for (const item of agenda.upcoming) {
    const label =
      format.dayDiff(item.startTime) === 1 ? 'Tomorrow' : format.shortDay(item.startTime);
    const list = days.get(label) ?? [];
    list.push(toItemView(item, format, 'later', now));
    days.set(label, list);
  }

  const view: AgendaView = {
    today,
    upcomingDays: [...days].map(([label, items]) => ({ label, items })),
    later: agenda.later
      ? {
          ...toItemView(agenda.later, format, 'later', now),
          dayLabel: format.shortDay(agenda.later.startTime),
        }
      : null,
  };
  return view;
}

export function buildMonthView(
  data: MonthEarnings,
  format: ClientFormatter,
  earningsFormat: EarningsFormatter,
): MonthView {
  const { summary, previous, nextPayment } = data;
  const money = (amount: number) => format.money(amount, summary.currency);
  // The 15th avoids any timezone edge when naming the month.
  const monthName = format.monthName(new Date(Date.UTC(data.year, data.month - 1, 15)));
  const previousName = format.monthName(new Date(Date.UTC(previous.year, previous.month - 1, 15)));
  const notInBank = summary.scheduledAmount + summary.availableAmount + summary.onTheWayAmount;

  let nextPayout: MonthView['nextPayout'] = null;
  if (nextPayment) {
    const day = nextPayment.bankBy ? earningsFormat.bankDay(nextPayment.bankBy) : null;
    nextPayout = {
      amount: format.money(nextPayment.amount, nextPayment.currency),
      when:
        nextPayment.kind === 'on_the_way'
          ? day
            ? `arrives ${day}`
            : 'on its way'
          : day
            ? `expected ${day}`
            : 'date to be confirmed',
    };
  }

  return {
    monthName,
    youEarned: money(summary.netAmount),
    sessions: summary.totalSessions,
    packSales: summary.totalPackSales,
    clientPaid: money(summary.grossAmount),
    previousLabel: `${previousName}: ${format.money(previous.summary.netAmount, previous.summary.currency)}`,
    onItsWay: notInBank > 0 ? money(notInBank) : null,
    nextPayout,
  };
}
