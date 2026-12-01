'use server';

import { db } from '@/drizzle/db';
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- ScheduleTable used in db.query.ScheduleTable (Drizzle ORM pattern)
import { BlockedDatesTable, ScheduleTable } from '@/drizzle/schema';
import { getAuthorizedExpertId } from '@/lib/auth/roles.server';
import { formatInTimeZone, toDate } from 'date-fns-tz';
import { and, eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';

interface BlockedDateInput {
  date: Date;
  reason?: string;
  timezone?: string;
}

interface BlockedDate {
  id: number;
  date: Date;
  reason?: string;
  timezone: string;
}

/** A blocked_dates row as the schedule page uses it: midnight of that day in its timezone. */
function toBlockedDate(row: {
  id: number;
  date: string;
  reason: string | null;
  timezone: string;
}): BlockedDate {
  return {
    id: row.id,
    date: toDate(`${row.date}T00:00:00`, { timeZone: row.timezone }),
    reason: row.reason || undefined,
    timezone: row.timezone,
  };
}

const BLOCKED_DATE_COLUMNS = {
  id: BlockedDatesTable.id,
  date: BlockedDatesTable.date,
  timezone: BlockedDatesTable.timezone,
  reason: BlockedDatesTable.reason,
};

/** Blocks the given days and returns the new rows, so the page can show them without refetching. */
export async function addBlockedDates(dates: BlockedDateInput[]): Promise<BlockedDate[]> {
  // Expert-only: actions are callable from any URL, so check the role here.
  const userId = await getAuthorizedExpertId();
  if (!userId) throw new Error('Unauthorized');

  // Get user's timezone from their schedule as fallback
  const schedule = await db.query.ScheduleTable.findFirst({
    where: ({ clerkUserId }, { eq }) => eq(clerkUserId, userId),
  });

  const defaultTimezone = schedule?.timezone || 'UTC';

  const values = dates.map((date) => {
    const timezone = date.timezone || defaultTimezone;
    // Convert the input date to the target timezone first
    const dateInTimezone = toDate(date.date, { timeZone: timezone });
    return {
      clerkUserId: userId,
      date: formatInTimeZone(dateInTimezone, timezone, 'yyyy-MM-dd'),
      timezone,
      reason: date.reason,
    };
  });

  const inserted = await db
    .insert(BlockedDatesTable)
    .values(values)
    .returning(BLOCKED_DATE_COLUMNS);
  revalidatePath('/booking/schedule');

  return inserted.map(toBlockedDate);
}

export async function removeBlockedDate(id: number): Promise<void> {
  // Expert-only: actions are callable from any URL, so check the role here.
  const userId = await getAuthorizedExpertId();
  if (!userId) throw new Error('Unauthorized');

  await db
    .delete(BlockedDatesTable)
    .where(and(eq(BlockedDatesTable.id, id), eq(BlockedDatesTable.clerkUserId, userId)));

  revalidatePath('/booking/schedule');
}

export async function getBlockedDates(): Promise<BlockedDate[]> {
  // Expert-only: actions are callable from any URL, so check the role here.
  const userId = await getAuthorizedExpertId();
  if (!userId) throw new Error('Unauthorized');

  const blockedDates = await db.query.BlockedDatesTable.findMany({
    where: (table, { eq }) => eq(table.clerkUserId, userId),
    orderBy: (table) => [table.date],
  });

  return blockedDates.map(toBlockedDate);
}

/**
 * Update a blocked date atomically
 */
export async function updateBlockedDate(
  id: number,
  updates: { date: Date; reason?: string; timezone: string },
): Promise<BlockedDate> {
  // Expert-only: actions are callable from any URL, so check the role here.
  const userId = await getAuthorizedExpertId();

  if (!userId) {
    throw new Error('User not authenticated');
  }

  // Convert the input date to the target timezone first (consistent with addBlockedDates)
  const dateInTimezone = toDate(updates.date, { timeZone: updates.timezone });
  const formattedDate = formatInTimeZone(dateInTimezone, updates.timezone, 'yyyy-MM-dd');

  // Perform atomic update with returning clause
  const [updatedRecord] = await db
    .update(BlockedDatesTable)
    .set({
      date: formattedDate,
      timezone: updates.timezone,
      reason: updates.reason,
      updatedAt: new Date(),
    })
    .where(and(eq(BlockedDatesTable.id, id), eq(BlockedDatesTable.clerkUserId, userId)))
    .returning(BLOCKED_DATE_COLUMNS);

  if (!updatedRecord) {
    throw new Error('Blocked date not found or you do not have permission to update it');
  }

  // Revalidate the schedule page
  revalidatePath('/booking/schedule');

  return toBlockedDate(updatedRecord);
}
