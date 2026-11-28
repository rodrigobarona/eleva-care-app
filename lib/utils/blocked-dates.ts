import { formatInTimeZone } from 'date-fns-tz';

export type BlockedDateLike = {
  /** Calendar date (yyyy-MM-dd) in `timezone`. */
  date: string;
  timezone: string;
};

/**
 * Whether an appointment touches a blocked date, judged in each blocked
 * date's own timezone (start date, end date, or a span crossing it).
 */
export function findBlockedDateConflict<T extends BlockedDateLike>(
  startTime: Date,
  endTime: Date,
  blockedDates: T[],
): T | null {
  for (const blockedDate of blockedDates) {
    // formatInTimeZone converts to the zone; date-fns-tz `format` with a
    // timeZone option does not (it only affects zone tokens).
    const startDate = formatInTimeZone(startTime, blockedDate.timezone, 'yyyy-MM-dd');
    const endDate = formatInTimeZone(endTime, blockedDate.timezone, 'yyyy-MM-dd');
    if (startDate === blockedDate.date || endDate === blockedDate.date) return blockedDate;
  }
  return null;
}
