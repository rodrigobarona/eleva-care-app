import { db } from '@/drizzle/db';
import { EventTable, MeetingTable, SlotReservationTable } from '@/drizzle/schema';
import { generateCustomerId } from '@/lib/utils/customerUtils';
import { type ClientSessionPayment, sessionPayment } from '@/server/clients';
import { getExpertTimezone } from '@/server/earnings';
import { fromZonedTime, toZonedTime } from 'date-fns-tz';
import { and, asc, desc, eq, gt, gte, lt, type SQL, sql } from 'drizzle-orm';
import 'server-only';

/**
 * The Bookings page: an expert's sessions and the slots held while a
 * Multibanco payment is pending, split into Today / Upcoming / Past by the
 * calendar day in the expert's schedule timezone.
 */

export const BOOKING_VIEWS = ['today', 'upcoming', 'past', 'all'] as const;
export type BookingsView = (typeof BOOKING_VIEWS)[number];

/** Bookings shown per page; "Show more" adds this many. */
export const BOOKINGS_PAGE_SIZE = 50;
const MAX_LIMIT = 1000;

export function parseBookingsView(value: string | undefined): BookingsView {
  return BOOKING_VIEWS.includes(value as BookingsView) ? (value as BookingsView) : 'today';
}

/** `?limit=`: a multiple of the page size between one page and MAX_LIMIT. */
export function parseBookingsLimit(value: string | undefined): number {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(parsed) || parsed <= BOOKINGS_PAGE_SIZE) return BOOKINGS_PAGE_SIZE;
  return Math.min(Math.ceil(parsed / BOOKINGS_PAGE_SIZE) * BOOKINGS_PAGE_SIZE, MAX_LIMIT);
}

export type BookingSession = {
  kind: 'session';
  id: string;
  startTime: Date;
  endTime: Date;
  serviceName: string;
  guestName: string;
  guestEmail: string;
  guestPhone: string | null;
  guestNotes: string | null;
  meetingUrl: string | null;
  payment: ClientSessionPayment;
  /** The Stripe checkout the session was booked at; null for a free one. */
  checkoutSessionId: string | null;
  /** Opaque id for the client page. */
  clientId: string;
};

export type BookingReservation = {
  kind: 'reservation';
  id: string;
  startTime: Date;
  endTime: Date;
  serviceName: string;
  guestEmail: string;
  /** When the held slot is released if the payment isn't finished. */
  expiresAt: Date;
  clientId: string;
};

export type BookingItem = BookingSession | BookingReservation;

export type BookingCounts = Record<BookingsView, number>;

export type BookingsPage = {
  timezone: string;
  view: BookingsView;
  /** Soonest first for Today and Upcoming, most recent first for Past and All. */
  items: BookingItem[];
  /** More bookings than `limit` in this view. */
  hasMore: boolean;
  counts: BookingCounts;
};

/** Midnight at the start of `date`'s day in `timeZone`, plus `days`. */
export function startOfDayIn(date: Date, timeZone: string, days = 0) {
  const zoned = toZonedTime(date, timeZone);
  zoned.setHours(0, 0, 0, 0);
  zoned.setDate(zoned.getDate() + days);
  return fromZonedTime(zoned, timeZone);
}

export type DayWindows = { todayStart: Date; tomorrowStart: Date };

/** Which tab a booking starting at `startTime` belongs to (besides All). */
export function bookingViewOf(startTime: Date, { todayStart, tomorrowStart }: DayWindows) {
  if (startTime < todayStart) return 'past' as const;
  if (startTime < tomorrowStart) return 'today' as const;
  return 'upcoming' as const;
}

/** Soonest first for Today/Upcoming, most recent first for Past/All. */
export function sortBookings<T extends { startTime: Date }>(items: T[], view: BookingsView) {
  const ascending = view === 'today' || view === 'upcoming';
  return items.toSorted((left, right) =>
    ascending
      ? left.startTime.getTime() - right.startTime.getTime()
      : right.startTime.getTime() - left.startTime.getTime(),
  );
}

function meetingWindow(view: BookingsView, { todayStart, tomorrowStart }: DayWindows) {
  switch (view) {
    case 'today':
      return and(
        gte(MeetingTable.startTime, todayStart),
        lt(MeetingTable.startTime, tomorrowStart),
      );
    case 'upcoming':
      return gte(MeetingTable.startTime, tomorrowStart);
    case 'past':
      return lt(MeetingTable.startTime, todayStart);
    default:
      return undefined;
  }
}

const countWhere = (condition: SQL | undefined) =>
  sql<number>`count(*) filter (where ${condition})`.mapWith(Number);

export async function getBookings({
  clerkUserId,
  view,
  limit = BOOKINGS_PAGE_SIZE,
  now = new Date(),
}: {
  clerkUserId: string;
  view: BookingsView;
  limit?: number;
  now?: Date;
}): Promise<BookingsPage> {
  const timezone = await getExpertTimezone(clerkUserId);
  const windows: DayWindows = {
    todayStart: startOfDayIn(now, timezone),
    tomorrowStart: startOfDayIn(now, timezone, 1),
  };
  const ascending = view === 'today' || view === 'upcoming';

  const [meetings, reservations, [meetingCounts]] = await Promise.all([
    db
      .select({
        id: MeetingTable.id,
        startTime: MeetingTable.startTime,
        endTime: MeetingTable.endTime,
        guestName: MeetingTable.guestName,
        guestEmail: MeetingTable.guestEmail,
        guestPhone: MeetingTable.guestPhone,
        guestNotes: MeetingTable.guestNotes,
        meetingUrl: MeetingTable.meetingUrl,
        stripePaymentStatus: MeetingTable.stripePaymentStatus,
        cancelledAt: MeetingTable.cancelledAt,
        stripePaymentIntentId: MeetingTable.stripePaymentIntentId,
        stripeSessionId: MeetingTable.stripeSessionId,
        eventName: EventTable.name,
        eventPrice: EventTable.price,
      })
      .from(MeetingTable)
      .innerJoin(EventTable, eq(EventTable.id, MeetingTable.eventId))
      .where(and(eq(MeetingTable.clerkUserId, clerkUserId), meetingWindow(view, windows)))
      .orderBy(ascending ? asc(MeetingTable.startTime) : desc(MeetingTable.startTime))
      // One extra row tells whether there are more.
      .limit(limit + 1),
    // Active holds only: there are few, so they're all loaded and split here.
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
        ),
      ),
    db
      .select({
        today: countWhere(meetingWindow('today', windows)),
        upcoming: countWhere(meetingWindow('upcoming', windows)),
        past: countWhere(meetingWindow('past', windows)),
        all: sql<number>`count(*)`.mapWith(Number),
      })
      .from(MeetingTable)
      .where(eq(MeetingTable.clerkUserId, clerkUserId)),
  ]);

  const counts: BookingCounts = {
    today: meetingCounts?.today ?? 0,
    upcoming: meetingCounts?.upcoming ?? 0,
    past: meetingCounts?.past ?? 0,
    all: (meetingCounts?.all ?? 0) + reservations.length,
  };
  for (const reservation of reservations) {
    counts[bookingViewOf(reservation.startTime, windows)] += 1;
  }

  const items: BookingItem[] = [
    ...meetings.map(
      (row): BookingSession => ({
        kind: 'session',
        id: row.id,
        startTime: row.startTime,
        endTime: row.endTime,
        serviceName: row.eventName,
        guestName: row.guestName,
        guestEmail: row.guestEmail,
        guestPhone: row.guestPhone,
        guestNotes: row.guestNotes,
        meetingUrl: row.meetingUrl,
        payment: sessionPayment(row),
        checkoutSessionId: row.stripeSessionId,
        clientId: generateCustomerId(clerkUserId, row.guestEmail),
      }),
    ),
    ...reservations
      .filter((row) => view === 'all' || bookingViewOf(row.startTime, windows) === view)
      .map(
        (row): BookingReservation => ({
          kind: 'reservation',
          id: row.id,
          startTime: row.startTime,
          endTime: row.endTime,
          serviceName: row.eventName,
          // Reservations store only the email.
          guestEmail: row.guestEmail,
          expiresAt: row.expiresAt,
          clientId: generateCustomerId(clerkUserId, row.guestEmail),
        }),
      ),
  ];
  const sorted = sortBookings(items, view);

  return {
    timezone,
    view,
    items: sorted.slice(0, limit),
    hasMore: sorted.length > limit,
    counts,
  };
}
