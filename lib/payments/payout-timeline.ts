/**
 * When a session's money is expected in the expert's bank.
 *
 * Mirrors the real payout path (see lib/integrations/qstash/schedules.ts):
 * 1. The client pays; the expert's share lands in their Stripe balance.
 * 2. `process-expert-transfers` (daily, 08:00 UTC) releases the session once
 *    its scheduled transfer time has passed (session end + 24 h, and at least
 *    7 days after payment so the funds are usable).
 * 3. `process-pending-payouts` (daily, 06:00 UTC) sends it to the bank once
 *    the session ended at least `PAYOUT_COMPLAINT_WINDOW_HOURS` ago.
 * 4. The bank receives it a couple of business days later (Stripe gives the
 *    exact date once the payout exists).
 *
 * These are estimates for display; the payout jobs remain the source of truth.
 */

/** Hours after a session ends before it can be paid out (complaint window). */
export const PAYOUT_COMPLAINT_WINDOW_HOURS = 24;

/** UTC hour of the daily `process-expert-transfers` run. */
export const TRANSFER_JOB_UTC_HOUR = 8;

/** UTC hour of the daily `process-pending-payouts` run. */
export const PAYOUT_JOB_UTC_HOUR = 6;

/** Business days a payout usually takes to reach the bank (SEPA). */
export const BANK_TRANSIT_BUSINESS_DAYS = 2;

const HOUR_MS = 60 * 60 * 1000;

/** First daily run at `hour` UTC that happens at or after `after`. */
export function nextDailyRunUtc(after: Date, hour: number): Date {
  const run = new Date(
    Date.UTC(after.getUTCFullYear(), after.getUTCMonth(), after.getUTCDate(), hour),
  );
  if (run.getTime() < after.getTime()) {
    run.setUTCDate(run.getUTCDate() + 1);
  }
  return run;
}

/** Adds business days (Mon–Fri, UTC); bank holidays are not known here. */
export function addBusinessDaysUtc(date: Date, days: number): Date {
  const result = new Date(date);
  let added = 0;
  while (added < days) {
    result.setUTCDate(result.getUTCDate() + 1);
    const weekday = result.getUTCDay();
    if (weekday !== 0 && weekday !== 6) added += 1;
  }
  return result;
}

function latest(...dates: Date[]): Date {
  return new Date(Math.max(...dates.map((date) => date.getTime())));
}

export type PayoutEstimate = {
  /** When the payout job is expected to send the money. */
  payoutAt: Date;
  /** When the money is expected in the bank. */
  bankBy: Date;
};

/**
 * Estimates the payout and bank dates for a session that hasn't been paid out.
 *
 * @param released true once the transfer job has released the session
 *   (transfer status COMPLETED); it then only waits for the payout job.
 */
export function estimatePayout({
  released,
  scheduledTransferTime,
  sessionEndTime,
  now,
}: {
  released: boolean;
  scheduledTransferTime: Date;
  sessionEndTime: Date;
  now: Date;
}): PayoutEstimate {
  const releasedAt = released
    ? now
    : nextDailyRunUtc(latest(scheduledTransferTime, now), TRANSFER_JOB_UTC_HOUR);
  const eligibleAt = latest(
    releasedAt,
    new Date(sessionEndTime.getTime() + PAYOUT_COMPLAINT_WINDOW_HOURS * HOUR_MS),
    now,
  );
  const payoutAt = nextDailyRunUtc(eligibleAt, PAYOUT_JOB_UTC_HOUR);
  return { payoutAt, bankBy: addBusinessDaysUtc(payoutAt, BANK_TRANSIT_BUSINESS_DAYS) };
}
