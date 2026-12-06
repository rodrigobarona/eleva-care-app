import type { DAYS_OF_WEEK_IN_ORDER } from '@/app/data/constants';
import type { ScheduleAvailabilityTable } from '@/drizzle/schema';
import {
  getActiveSlotReservations,
  getScheduleWithAvailabilities,
  getSchedulingSettings,
  loadActiveSlotReservations,
  loadScheduleWithAvailabilities,
  loadSchedulingSettings,
} from '@/lib/cache/scheduling-cache';
import 'core-js/actual/object/group-by';
import { addMinutes, isWithinInterval } from 'date-fns';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

interface ScheduleEvent {
  clerkUserId: string;
  durationInMinutes: number;
}

interface GetValidTimesOptions {
  /**
   * Stop after this many valid times. `times` is expected in ascending order, so
   * `{ limit: 1 }` returns the next available slot without evaluating the rest
   * of the booking window (used by the profile page's "next available" badge).
   */
  limit?: number;
  /**
   * Reuse the expert's schedule, reservations and settings already read in
   * this render (React `cache`). Only for page renders that evaluate several
   * events; booking validation leaves it off and reads live rows.
   */
  requestCached?: boolean;
  /**
   * The expert's scheduling settings when the caller already loaded them
   * (skips a duplicate query). `null` means "loaded, none saved".
   */
  settings?: {
    minimumNotice: number;
    beforeEventBuffer: number;
    afterEventBuffer: number;
  } | null;
}

const MINUTE_MS = 60_000;

export async function getValidTimesFromSchedule(
  times: Date[],
  event: ScheduleEvent,
  calendarEvents: Array<{ start: Date; end: Date }>,
  excludeGuestEmail?: string,
  options: GetValidTimesOptions = {},
) {
  // The three lookups are independent, so run them in parallel. Page renders
  // opt into the request cache so a badge per event reads them once.
  const loaders = options.requestCached
    ? {
        schedule: getScheduleWithAvailabilities,
        reservations: getActiveSlotReservations,
        settings: getSchedulingSettings,
      }
    : {
        schedule: loadScheduleWithAvailabilities,
        reservations: loadActiveSlotReservations,
        settings: loadSchedulingSettings,
      };
  const [schedule, activeReservations, settings] = await Promise.all([
    loaders.schedule(event.clerkUserId),
    // Active slot reservations for this expert
    loaders.reservations(event.clerkUserId),
    // Scheduling settings for minimum notice period and buffer times
    options.settings !== undefined
      ? Promise.resolve(options.settings)
      : loaders.settings(event.clerkUserId),
  ]);

  if (schedule == null) return [];

  // Every window is computed in the expert's timezone; an unknown zone would
  // make date formatting throw on the public booking page.
  if (!isValidTimeZone(schedule.timezone)) {
    console.error(
      `[getValidTimesFromSchedule] Schedule for ${event.clerkUserId} has an invalid timezone "${schedule.timezone}"; no times offered`,
    );
    return [];
  }

  // Other guests' holds (unpaid checkouts, Multibanco vouchers) block their
  // whole time range for all of the expert's events, like a calendar event:
  // a 10:00-11:00 hold also blocks 10:30. (The returning guest's own holds
  // don't block them.)
  const reservedIntervals = activeReservations
    .filter(
      (r) =>
        !excludeGuestEmail ||
        r.guestEmail.trim().toLowerCase() !== excludeGuestEmail.trim().toLowerCase(),
    )
    .map((r) => ({ start: r.startTime.getTime(), end: r.endTime.getTime() }));

  // Only log detailed reservation info in development
  if (process.env.NODE_ENV === 'development') {
    console.log(
      `[getValidTimesFromSchedule] Found ${activeReservations.length} active slot reservations:`,
      {
        expertId: event.clerkUserId,
        reservedSlots: activeReservations.map((r) => ({
          startTime: r.startTime.toISOString(),
          guestEmail: r.guestEmail,
          expiresAt: r.expiresAt.toISOString(),
        })),
      },
    );
  }

  const minimumNotice = settings?.minimumNotice ?? 1440; // Default to 24 hours if not set
  const beforeEventBuffer = settings?.beforeEventBuffer ?? 15; // Default to 15 minutes if not set
  const afterEventBuffer = settings?.afterEventBuffer ?? 15; // Default to 15 minutes if not set

  const earliestPossibleTime = addMinutes(new Date(), minimumNotice);

  // --- Loop-invariant work, hoisted out of the per-slot loop ---------------
  // A booking page evaluates thousands of slots (e.g. 60 days x 48 slots/day)
  // against every calendar event, so per-slot allocations and timezone math
  // dominate the CPU cost of rendering availability.

  // Calendar events and held slots as epoch-ms pairs (avoids Date
  // allocation per comparison)
  const busyIntervals = [
    ...calendarEvents.map((calendarEvent) => ({
      start: calendarEvent.start.getTime(),
      end: calendarEvent.end.getTime(),
    })),
    ...reservedIntervals,
  ];

  const groupedAvailabilities = Object.groupBy(schedule.availabilities, (a) => a.dayOfWeek);

  // Availability windows depend only on the slot's calendar day in the
  // expert's timezone. Slots come in ascending order, so keep the current
  // day's UTC bounds and only redo the timezone math when a slot leaves them.
  let currentDay: {
    startMs: number;
    endMs: number;
    windows: Array<{ start: Date; end: Date }>;
  } | null = null;
  const getDayAvailabilities = (time: Date) => {
    const timeMs = time.getTime();
    if (currentDay && timeMs >= currentDay.startMs && timeMs < currentDay.endMs) {
      return currentDay.windows;
    }
    const zonedDay = formatInTimeZone(time, schedule.timezone, 'yyyy-MM-dd');
    currentDay = {
      startMs: fromZonedTime(`${zonedDay}T00:00:00`, schedule.timezone).getTime(),
      endMs: fromZonedTime(`${nextCalendarDay(zonedDay)}T00:00:00`, schedule.timezone).getTime(),
      windows: getAvailabilities(groupedAvailabilities, zonedDay, schedule.timezone),
    };
    return currentDay.windows;
  };

  const beforeBufferMs = beforeEventBuffer * MINUTE_MS;
  const afterBufferMs = (event.durationInMinutes + afterEventBuffer) * MINUTE_MS;
  const limit = options.limit ?? Number.POSITIVE_INFINITY;

  const validTimes: Date[] = [];
  for (const time of times) {
    if (validTimes.length >= limit) break;

    // Minimum notice. (The old per-day rule for notices of 24h+ — skip
    // earlier days, cut the transition day at the notice — was exactly this
    // comparison, but computed day boundaries in the server's timezone.)
    if (time < earliestPossibleTime) continue;

    // Meeting window including buffers (epoch ms)
    const timeMs = time.getTime();
    const meetingStartWithBuffer = timeMs - beforeBufferMs;
    const meetingEndWithBuffer = timeMs + afterBufferMs;

    // Check if the meeting time (including buffers) overlaps with any calendar event
    const hasCalendarConflict = busyIntervals.some(
      (busy) =>
        (meetingStartWithBuffer >= busy.start && meetingStartWithBuffer < busy.end) ||
        (meetingEndWithBuffer > busy.start && meetingEndWithBuffer <= busy.end) ||
        (meetingStartWithBuffer <= busy.start && meetingEndWithBuffer >= busy.end),
    );

    if (hasCalendarConflict) continue;

    const availabilities = getDayAvailabilities(time);
    if (availabilities.length === 0) continue;

    const eventInterval = {
      start: new Date(meetingStartWithBuffer), // Include buffer before event
      end: new Date(meetingEndWithBuffer), // Include buffer after event
    };

    const isTimeValid = availabilities.some(
      (availability) =>
        isWithinInterval(eventInterval.start, availability) &&
        isWithinInterval(eventInterval.end, availability),
    );

    if (isTimeValid) {
      validTimes.push(time);
    }
  }

  // Only log detailed results in development
  if (process.env.NODE_ENV === 'development') {
    console.log(
      `[getValidTimesFromSchedule] Returning ${validTimes.length} valid times out of ${times.length} requested`,
    );
  }

  return validTimes;
}

function isValidTimeZone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

/** "yyyy-MM-dd" → the next calendar date, "yyyy-MM-dd". */
function nextCalendarDay(day: string): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/** ISO weekday (1 = Monday … 7 = Sunday) → schedule day name. */
const ISO_WEEKDAYS = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
] as const satisfies readonly (typeof DAYS_OF_WEEK_IN_ORDER)[number][];

/** "9:00" / "09:00" → "09:00" (the schedule form allows a 1-digit hour). */
function padTime(time: string): string {
  const [hours = '0', minutes = '0'] = time.split(':');
  return `${hours.padStart(2, '0')}:${minutes.padStart(2, '0')}`;
}

/**
 * The expert's availability windows on one calendar day of *their* timezone
 * (`zonedDay` = "yyyy-MM-dd"), as UTC instants. Both the weekday and the
 * wall-clock hours are read in the schedule's timezone, never the server's,
 * so a 23:00 Monday slot in São Paulo (02:00 Tuesday UTC) is a Monday slot,
 * and DST days get the right offset.
 */
export function getAvailabilities(
  groupedAvailabilities: Partial<
    Record<
      (typeof DAYS_OF_WEEK_IN_ORDER)[number],
      (typeof ScheduleAvailabilityTable.$inferSelect)[]
    >
  >,
  zonedDay: string,
  timezone: string,
) {
  // Noon UTC on that date is the same calendar day in every timezone.
  const isoWeekday = new Date(`${zonedDay}T12:00:00Z`).getUTCDay() || 7;
  const availabilities = groupedAvailabilities[ISO_WEEKDAYS[isoWeekday - 1]];
  if (availabilities == null) return [];

  return availabilities.map(({ startTime, endTime }) => ({
    start: fromZonedTime(`${zonedDay}T${padTime(startTime)}:00`, timezone),
    end: fromZonedTime(`${zonedDay}T${padTime(endTime)}:00`, timezone),
  }));
}
