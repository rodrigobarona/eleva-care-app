import { db } from '@/drizzle/db';
import { toDate } from 'date-fns-tz';

/**
 * An expert's blocked dates for their public booking page.
 *
 * Not a `'use server'` action (it takes any expert's ID), and without the
 * private `reason`: the result is sent to the visitor's browser.
 */
export async function getPublicBlockedDates(
  clerkUserId: string,
): Promise<Array<{ id: number; date: Date; timezone: string }>> {
  const blockedDates = await db.query.BlockedDatesTable.findMany({
    where: (table, { eq }) => eq(table.clerkUserId, clerkUserId),
    orderBy: (table) => [table.date],
  });

  return blockedDates.map((blocked) => ({
    id: blocked.id,
    // Midnight of that date in the expert's timezone
    date: toDate(`${blocked.date}T00:00:00`, { timeZone: blocked.timezone }),
    timezone: blocked.timezone,
  }));
}
