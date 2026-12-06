import { db } from '@/drizzle/db';
import { ScheduleTable, schedulingSettings, SlotReservationTable } from '@/drizzle/schema';
import { and, eq, gt } from 'drizzle-orm';
import { cache } from 'react';

/**
 * An expert's scheduling data: live loaders, plus request-cached versions for
 * page renders.
 *
 * The public profile renders one "next available" badge per event, and each
 * badge used to re-read the same settings (twice), schedule and reservations,
 * so an expert with 4 services cost ~16 queries per profile view. The cached
 * versions dedupe them within one server render (page + generateMetadata +
 * every event card). Availability stays live across requests.
 *
 * Booking validation (server actions, route handlers) must use the live
 * loaders so it never decides on rows read earlier in the same request.
 */

/** The expert's scheduling settings, or undefined when none are saved. */
export function loadSchedulingSettings(clerkUserId: string) {
  return db.query.schedulingSettings.findFirst({
    where: eq(schedulingSettings.userId, clerkUserId),
  });
}

/** The expert's weekly schedule with its availability windows. */
export function loadScheduleWithAvailabilities(clerkUserId: string) {
  return db.query.ScheduleTable.findFirst({
    where: eq(ScheduleTable.clerkUserId, clerkUserId),
    with: { availabilities: true },
  });
}

/** Slot holds (unpaid checkouts, Multibanco vouchers) that have not expired yet. */
export function loadActiveSlotReservations(clerkUserId: string) {
  return db.query.SlotReservationTable.findMany({
    where: and(
      eq(SlotReservationTable.clerkUserId, clerkUserId),
      gt(SlotReservationTable.expiresAt, new Date()),
    ),
  });
}

/** Request-cached `loadSchedulingSettings`, for page renders only. */
export const getSchedulingSettings = cache(loadSchedulingSettings);

/** Request-cached `loadScheduleWithAvailabilities`, for page renders only. */
export const getScheduleWithAvailabilities = cache(loadScheduleWithAvailabilities);

/** Request-cached `loadActiveSlotReservations`, for page renders only. */
export const getActiveSlotReservations = cache(loadActiveSlotReservations);
