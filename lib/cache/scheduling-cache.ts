import { db } from '@/drizzle/db';
import { ScheduleTable, schedulingSettings, SlotReservationTable } from '@/drizzle/schema';
import { and, eq, gt } from 'drizzle-orm';
import { cache } from 'react';

/**
 * An expert's scheduling data, read at most once per request.
 *
 * The public profile renders one "next available" badge per event, and each
 * badge used to re-read the same settings (twice), schedule and reservations,
 * so an expert with 4 services cost ~16 queries per profile view. React's
 * `cache` dedupes them within one server request (page + generateMetadata +
 * every event card). Outside a React request (route handlers, scripts, tests)
 * `cache` does not memoize, so callers always see fresh rows there.
 *
 * Request-scoped only: availability stays live across requests.
 */

/** The expert's scheduling settings, or undefined when none are saved. */
export const getSchedulingSettings = cache(async (clerkUserId: string) => {
  return db.query.schedulingSettings.findFirst({
    where: eq(schedulingSettings.userId, clerkUserId),
  });
});

/** The expert's weekly schedule with its availability windows. */
export const getScheduleWithAvailabilities = cache(async (clerkUserId: string) => {
  return db.query.ScheduleTable.findFirst({
    where: eq(ScheduleTable.clerkUserId, clerkUserId),
    with: { availabilities: true },
  });
});

/** Slot holds (unpaid checkouts, Multibanco vouchers) that have not expired yet. */
export const getActiveSlotReservations = cache(async (clerkUserId: string) => {
  return db.query.SlotReservationTable.findMany({
    where: and(
      eq(SlotReservationTable.clerkUserId, clerkUserId),
      gt(SlotReservationTable.expiresAt, new Date()),
    ),
  });
});
