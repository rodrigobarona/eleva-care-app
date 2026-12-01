import { db } from '@/drizzle/db';
import {
  BookingRequestTable,
  EventTable,
  MeetingTable,
  SessionPackTable,
  UserTable,
} from '@/drizzle/schema';
import { DEFAULT_SCHEDULING_SETTINGS } from '@/lib/constants/scheduling';
import { stripe } from '@/lib/integrations/stripe';
import { getValidTimesFromSchedule } from '@/lib/utils/server/scheduling';
import { getPublicBlockedDates } from '@/server/blocked-dates-public';
import GoogleCalendarService from '@/server/googleCalendar';
import { formatInTimeZone } from 'date-fns-tz';
import { and, count, desc, eq, gte, inArray } from 'drizzle-orm';
import { cache } from 'react';
import 'server-only';

/**
 * What the expert dashboard needs beyond the agenda and earnings: open slots,
 * problems that would cost bookings or payouts, and first-booking progress.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** "Open slots": this many days ahead. */
export const OPEN_SLOTS_DAYS = 7;
/** No opening within this many days is a problem worth flagging. */
const NO_AVAILABILITY_DAYS = 14;

export type OpenSlots = {
  /** The service the slots are for (the expert's most-booked active one). */
  event: { id: string; name: string; slug: string; durationInMinutes: number };
  /** Open start times in the next OPEN_SLOTS_DAYS days, ascending. */
  slots: Date[];
  /** When `slots` is empty: the first opening within NO_AVAILABILITY_DAYS. */
  nextOpening: Date | null;
  /** Google Calendar couldn't be read, so the slots may be wrong. */
  calendarError: boolean;
};

/** The active service clients book most (last 90 days); else the first active one. */
async function mainEvent(clerkUserId: string, now: Date) {
  const events = await db
    .select({
      id: EventTable.id,
      name: EventTable.name,
      slug: EventTable.slug,
      durationInMinutes: EventTable.durationInMinutes,
      clerkUserId: EventTable.clerkUserId,
    })
    .from(EventTable)
    .where(and(eq(EventTable.clerkUserId, clerkUserId), eq(EventTable.isActive, true)))
    .orderBy(EventTable.order);
  if (events.length <= 1) return events[0] ?? null;

  const booked = await db
    .select({ eventId: MeetingTable.eventId, total: count() })
    .from(MeetingTable)
    .where(
      and(
        inArray(
          MeetingTable.eventId,
          events.map((event) => event.id),
        ),
        gte(MeetingTable.startTime, new Date(now.getTime() - 90 * DAY_MS)),
      ),
    )
    .groupBy(MeetingTable.eventId)
    .orderBy(desc(count()));
  const top = booked[0]?.eventId;
  return events.find((event) => event.id === top) ?? events[0];
}

/**
 * Open times for the expert's main service, the same way the booking page
 * computes them (schedule, buffers, notice, holds, Google Calendar), minus
 * blocked dates. Cached per request: the slots card and "needs attention"
 * share it.
 */
export const getOpenSlots = cache(
  async (clerkUserId: string, nowIso: string): Promise<OpenSlots | null> => {
    const now = new Date(nowIso);
    const [event, settings, blockedDates] = await Promise.all([
      mainEvent(clerkUserId, now),
      db.query.schedulingSettings.findFirst({
        where: ({ userId }, { eq: equals }) => equals(userId, clerkUserId),
      }),
      getPublicBlockedDates(clerkUserId),
    ]);
    if (!event) return null;

    const interval = settings?.timeSlotInterval || DEFAULT_SCHEDULING_SETTINGS.timeSlotInterval;
    const start = new Date(Math.ceil(now.getTime() / (interval * 60_000)) * interval * 60_000);
    // Never past the booking window: clients can't book beyond it.
    const bookingWindowDays =
      settings?.bookingWindowDays || DEFAULT_SCHEDULING_SETTINGS.bookingWindowDays;
    const end = new Date(
      start.getTime() + Math.min(NO_AVAILABILITY_DAYS, bookingWindowDays) * DAY_MS,
    );
    const weekEnd = new Date(Math.min(start.getTime() + OPEN_SLOTS_DAYS * DAY_MS, end.getTime()));

    let calendarEvents: Array<{ start: Date; end: Date }> = [];
    let calendarError = false;
    try {
      calendarEvents = await GoogleCalendarService.getInstance().getCalendarEventTimes(
        clerkUserId,
        { start, end },
      );
    } catch {
      calendarError = true;
    }

    const blockedDays = new Set(
      blockedDates.map((blocked) => formatInTimeZone(blocked.date, blocked.timezone, 'yyyy-MM-dd')),
    );
    const isBlocked = (time: Date) =>
      blockedDates.some((blocked) =>
        blockedDays.has(formatInTimeZone(time, blocked.timezone, 'yyyy-MM-dd')),
      );

    const candidates = (until: Date, from: Date) => {
      const times: Date[] = [];
      for (let time = from.getTime(); time < until.getTime(); time += interval * 60_000) {
        times.push(new Date(time));
      }
      return times;
    };
    const scheduleSettings = settings
      ? {
          minimumNotice: settings.minimumNotice,
          beforeEventBuffer: settings.beforeEventBuffer,
          afterEventBuffer: settings.afterEventBuffer,
        }
      : null;

    const week = (
      await getValidTimesFromSchedule(
        candidates(weekEnd, start),
        event,
        calendarEvents,
        undefined,
        {
          settings: scheduleSettings,
        },
      )
    ).filter((time) => !isBlocked(time));

    let nextOpening: Date | null = null;
    if (week.length === 0) {
      // Only the first opening matters here, so stop at the first valid time.
      const later = await getValidTimesFromSchedule(
        candidates(end, weekEnd),
        event,
        calendarEvents,
        undefined,
        { settings: scheduleSettings, limit: 50 },
      );
      nextOpening = later.find((time) => !isBlocked(time)) ?? null;
    }

    return {
      event: {
        id: event.id,
        name: event.name,
        slug: event.slug,
        durationInMinutes: event.durationInMinutes,
      },
      slots: week,
      nextOpening,
      calendarError,
    };
  },
);

export type AttentionItem =
  | { kind: 'calendar' }
  | { kind: 'stripeInfo'; deadline: Date | null }
  | { kind: 'payoutsPaused' }
  | { kind: 'noAvailability'; serviceName: string };

/**
 * Problems that cost bookings or payouts, only when present: Google Calendar
 * disconnected (no Meet links, double bookings), Stripe asking for
 * information or payouts paused, and nothing bookable in the next two weeks.
 */
export async function getNeedsAttention(
  clerkUserId: string,
  nowIso: string,
): Promise<AttentionItem[]> {
  const [hasCalendar, user, openSlots] = await Promise.all([
    GoogleCalendarService.getInstance().hasValidTokens(clerkUserId),
    db.query.UserTable.findFirst({
      where: eq(UserTable.clerkUserId, clerkUserId),
      columns: { stripeConnectAccountId: true },
    }),
    getOpenSlots(clerkUserId, nowIso).catch(() => null),
  ]);

  const items: AttentionItem[] = [];
  if (!hasCalendar || openSlots?.calendarError) items.push({ kind: 'calendar' });

  if (user?.stripeConnectAccountId) {
    try {
      const account = await stripe.accounts.retrieve(user.stripeConnectAccountId);
      const requirements = account.requirements;
      const due = [...(requirements?.past_due ?? []), ...(requirements?.currently_due ?? [])];
      if (!account.payouts_enabled) {
        items.push({ kind: 'payoutsPaused' });
      } else if (due.length > 0) {
        items.push({
          kind: 'stripeInfo',
          deadline: requirements?.current_deadline
            ? new Date(requirements.current_deadline * 1000)
            : null,
        });
      }
    } catch (error) {
      console.error('[dashboard] Stripe account status failed to load:', error);
    }
  }

  if (openSlots && openSlots.slots.length === 0 && !openSlots.nextOpening) {
    items.push({ kind: 'noAvailability', serviceName: openSlots.event.name });
  }
  return items;
}

export type FirstBookingStatus = {
  /** Any booking ever (paid, free or awaiting payment). */
  hasBooking: boolean;
  hasPack: boolean;
};

export async function getFirstBookingStatus(clerkUserId: string): Promise<FirstBookingStatus> {
  const [meeting, pack] = await Promise.all([
    db.query.MeetingTable.findFirst({
      where: eq(MeetingTable.clerkUserId, clerkUserId),
      columns: { id: true },
    }),
    db.query.SessionPackTable.findFirst({
      where: eq(SessionPackTable.clerkUserId, clerkUserId),
      columns: { id: true },
    }),
  ]);
  return { hasBooking: Boolean(meeting), hasPack: Boolean(pack) };
}

export type OpenBookingRequest = {
  id: string;
  guestName: string;
  guestEmail: string;
  guestPhone: string | null;
  preferredDays: string[];
  preferredTimes: string[];
  notes: string | null;
  timezone: string | null;
  createdAt: Date;
  event: { id: string; name: string; durationInMinutes: number };
};

/** Requests for a time the expert hasn't answered yet, oldest first. */
export async function getOpenBookingRequests(clerkUserId: string): Promise<OpenBookingRequest[]> {
  const rows = await db.query.BookingRequestTable.findMany({
    where: and(
      eq(BookingRequestTable.expertClerkUserId, clerkUserId),
      eq(BookingRequestTable.status, 'new'),
    ),
    with: { event: { columns: { id: true, name: true, durationInMinutes: true } } },
    orderBy: (table, { asc }) => [asc(table.createdAt)],
    limit: 20,
  });
  return rows.map((row) => ({
    id: row.id,
    guestName: row.guestName,
    guestEmail: row.guestEmail,
    guestPhone: row.guestPhone,
    preferredDays: row.preferredDays,
    preferredTimes: row.preferredTimes,
    notes: row.notes,
    timezone: row.timezone,
    createdAt: row.createdAt,
    event: row.event,
  }));
}
