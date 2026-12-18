import { db } from '@/drizzle/db';
import { EventTable, MeetingTable, SlotReservationTable } from '@/drizzle/schema';
import { generateCustomerId } from '@/lib/utils/customerUtils';
import { type ClientSessionPayment, sessionPayment } from '@/server/clients';
import {
  type EarningsSummary,
  getDatabaseEarningsForMonths,
  type NextPayment,
  yearMonthIn,
} from '@/server/earnings';
import { fromZonedTime, toZonedTime } from 'date-fns-tz';
import { and, asc, eq, gt, gte, lt } from 'drizzle-orm';
import 'server-only';

/** Data for the expert dashboard home. */

export type AgendaItem = {
  id: string;
  /** A booked session, or a slot held while a Multibanco payment is pending. */
  kind: 'session' | 'reservation';
  startTime: Date;
  endTime: Date;
  serviceName: string;
  clientName: string;
  clientEmail: string;
  /** Opaque id for the client page. */
  clientId: string;
  meetingUrl: string | null;
  payment: ClientSessionPayment | null;
  /** For a reservation: when the held slot is released if still unpaid. */
  expiresAt: Date | null;
};

export type ExpertAgenda = {
  /** Today in the expert's timezone, done ones included. */
  today: AgendaItem[];
  /** After today, within the window. */
  upcoming: AgendaItem[];
  /** The first session after the window, when the window is empty. */
  later: AgendaItem | null;
};

/** Midnight at the start of `date`'s day in `timeZone`, plus `days`. */
function startOfDayIn(date: Date, timeZone: string, days = 0) {
  const zoned = toZonedTime(date, timeZone);
  zoned.setHours(0, 0, 0, 0);
  zoned.setDate(zoned.getDate() + days);
  return fromZonedTime(zoned, timeZone);
}

const meetingColumns = {
  id: MeetingTable.id,
  startTime: MeetingTable.startTime,
  endTime: MeetingTable.endTime,
  guestName: MeetingTable.guestName,
  guestEmail: MeetingTable.guestEmail,
  meetingUrl: MeetingTable.meetingUrl,
  stripePaymentStatus: MeetingTable.stripePaymentStatus,
  cancelledAt: MeetingTable.cancelledAt,
  stripePaymentIntentId: MeetingTable.stripePaymentIntentId,
  eventName: EventTable.name,
  eventPrice: EventTable.price,
};

type MeetingAgendaRow = {
  id: string;
  startTime: Date;
  endTime: Date;
  guestName: string;
  guestEmail: string;
  meetingUrl: string | null;
  stripePaymentStatus: 'pending' | 'processing' | 'succeeded' | 'failed' | 'refunded' | null;
  cancelledAt: Date | null;
  stripePaymentIntentId: string | null;
  eventName: string;
  eventPrice: number;
};

function meetingItem(clerkUserId: string, row: MeetingAgendaRow): AgendaItem | null {
  const payment = sessionPayment(row);
  // Refunded or failed: the session isn't happening.
  if (payment === 'refunded' || payment === 'failed' || payment === 'cancelled') return null;
  return {
    id: row.id,
    kind: 'session',
    startTime: row.startTime,
    endTime: row.endTime,
    serviceName: row.eventName,
    clientName: row.guestName,
    clientEmail: row.guestEmail,
    clientId: generateCustomerId(clerkUserId, row.guestEmail),
    meetingUrl: row.meetingUrl,
    payment,
    expiresAt: null,
  };
}

/** Today's sessions and the next `days` days, plus pending Multibanco holds. */
export async function getExpertAgenda({
  clerkUserId,
  timezone,
  now = new Date(),
  days = 7,
}: {
  clerkUserId: string;
  timezone: string;
  now?: Date;
  days?: number;
}): Promise<ExpertAgenda> {
  const todayStart = startOfDayIn(now, timezone);
  const tomorrowStart = startOfDayIn(now, timezone, 1);
  const windowEnd = startOfDayIn(now, timezone, days + 1);

  const [meetings, reservations] = await Promise.all([
    db
      .select(meetingColumns)
      .from(MeetingTable)
      .innerJoin(EventTable, eq(EventTable.id, MeetingTable.eventId))
      .where(
        and(
          eq(EventTable.clerkUserId, clerkUserId),
          gte(MeetingTable.startTime, todayStart),
          lt(MeetingTable.startTime, windowEnd),
        ),
      )
      .orderBy(asc(MeetingTable.startTime)),
    db
      .select({
        id: SlotReservationTable.id,
        startTime: SlotReservationTable.startTime,
        endTime: SlotReservationTable.endTime,
        guestEmail: SlotReservationTable.guestEmail,
        expiresAt: SlotReservationTable.expiresAt,
        eventName: EventTable.name,
      })
      .from(SlotReservationTable)
      .innerJoin(EventTable, eq(EventTable.id, SlotReservationTable.eventId))
      .where(
        and(
          eq(SlotReservationTable.clerkUserId, clerkUserId),
          gt(SlotReservationTable.expiresAt, now),
          gte(SlotReservationTable.startTime, todayStart),
          lt(SlotReservationTable.startTime, windowEnd),
        ),
      ),
  ]);

  const items = [
    ...meetings.map((row) => meetingItem(clerkUserId, row)),
    ...reservations.map(
      (row): AgendaItem => ({
        id: row.id,
        kind: 'reservation',
        startTime: row.startTime,
        endTime: row.endTime,
        serviceName: row.eventName,
        // Reservations store only the email.
        clientName: row.guestEmail,
        clientEmail: row.guestEmail,
        clientId: generateCustomerId(clerkUserId, row.guestEmail),
        meetingUrl: null,
        payment: null,
        expiresAt: row.expiresAt,
      }),
    ),
  ]
    .filter((item): item is AgendaItem => item !== null)
    .toSorted((left, right) => left.startTime.getTime() - right.startTime.getTime());

  const today = items.filter((item) => item.startTime < tomorrowStart);
  const upcoming = items.filter((item) => item.startTime >= tomorrowStart);

  let later: AgendaItem | null = null;
  if (upcoming.length === 0 && !today.some((item) => item.endTime > now)) {
    const next = await db
      .select(meetingColumns)
      .from(MeetingTable)
      .innerJoin(EventTable, eq(EventTable.id, MeetingTable.eventId))
      .where(and(eq(EventTable.clerkUserId, clerkUserId), gte(MeetingTable.startTime, windowEnd)))
      .orderBy(asc(MeetingTable.startTime))
      .limit(5);
    later = next.map((row) => meetingItem(clerkUserId, row)).find((item) => item !== null) ?? null;
  }

  return { today, upcoming, later };
}

export type MonthEarnings = {
  year: number;
  month: number;
  summary: EarningsSummary;
  previous: { year: number; month: number; summary: EarningsSummary };
  nextPayment: NextPayment | null;
};

/**
 * This month and last month by the earnings page's rules (database only, no
 * Stripe calls), and the next payout to the bank.
 */
export async function getMonthEarnings({
  clerkUserId,
  timezone,
  now = new Date(),
}: {
  clerkUserId: string;
  timezone: string;
  now?: Date;
}): Promise<MonthEarnings> {
  const { year, month } = yearMonthIn(now, timezone);
  const previous = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };

  // One load for both months: the previous year's rows are read only in
  // January, when last month is December of the year before.
  const [current, last] = await getDatabaseEarningsForMonths({
    clerkUserId,
    months: [{ year, month }, previous],
    now,
  });

  return {
    year,
    month,
    summary: current.periodSummary,
    previous: { ...previous, summary: last.periodSummary },
    nextPayment: current.nextPayment,
  };
}
