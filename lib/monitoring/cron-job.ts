import {
  sendHeartbeatFailure,
  sendHeartbeatSuccess,
} from '@/lib/integrations/betterstack/heartbeat';

import { alertAdmin } from './admin-alert';

/**
 * How every cron job reports a run, so a job that stops or keeps failing is
 * noticed:
 * - a BetterStack heartbeat per job (green when the run worked; red when it
 *   threw or any item in it failed; missing when the job didn't run at all);
 * - a Sentry error and an admin email (once a day per job) when it failed.
 *
 * A run with failed items still answers 200: a 500 makes QStash rerun the
 * whole job, which would redo the items that worked.
 */

export const CRON_JOBS = {
  'appointment-reminders': {
    name: '24-hour appointment reminders',
    heartbeatEnv: 'BETTERSTACK_APPOINTMENT_REMINDERS_HEARTBEAT',
  },
  'appointment-reminders-1hr': {
    name: 'Same-day appointment reminders',
    heartbeatEnv: 'BETTERSTACK_APPOINTMENT_REMINDERS_1HR_HEARTBEAT',
  },
  'process-expert-transfers': {
    name: 'Expert payout processing',
    heartbeatEnv: 'BETTERSTACK_EXPERT_TRANSFERS_HEARTBEAT',
  },
  'process-pending-payouts': {
    name: 'Expert payout to bank',
    heartbeatEnv: 'BETTERSTACK_PENDING_PAYOUTS_HEARTBEAT',
  },
  'check-upcoming-payouts': {
    name: 'Upcoming payout check',
    heartbeatEnv: 'BETTERSTACK_UPCOMING_PAYOUTS_HEARTBEAT',
  },
  'send-payment-reminders': {
    name: 'Multibanco payment reminders',
    heartbeatEnv: 'BETTERSTACK_PAYMENT_REMINDERS_HEARTBEAT',
  },
  'cleanup-expired-reservations': {
    name: 'Expired reservation cleanup',
    heartbeatEnv: 'BETTERSTACK_CLEANUP_RESERVATIONS_HEARTBEAT',
  },
  'cleanup-blocked-dates': {
    name: 'Blocked dates cleanup',
    heartbeatEnv: 'BETTERSTACK_CLEANUP_BLOCKED_DATES_HEARTBEAT',
  },
} as const;

export type CronJob = keyof typeof CRON_JOBS;

export type CronRunOutcome = {
  /** The run threw: nothing (or not everything) was attempted. */
  error?: unknown;
  /** Items that failed in a run that otherwise completed. */
  failed?: number;
  total?: number;
  /** A reason the run couldn't do its work without an item failing (e.g. lock unavailable). */
  problem?: string;
  details?: Record<string, unknown>;
};

export async function reportCronRun(job: CronJob, outcome: CronRunOutcome = {}): Promise<void> {
  const { name, heartbeatEnv } = CRON_JOBS[job];
  const heartbeat = { url: process.env[heartbeatEnv] ?? '', jobName: name };
  const { error, failed = 0, total, problem, details } = outcome;

  if (!error && failed === 0 && !problem) {
    await sendHeartbeatSuccess(heartbeat);
    return;
  }

  const summary = error
    ? `${name} failed`
    : [
        failed > 0 && `${failed}${total !== undefined ? ` of ${total}` : ''} item(s) failed`,
        problem,
      ]
        .filter(Boolean)
        .join('; ');

  await Promise.all([
    sendHeartbeatFailure(heartbeat, error ?? new Error(summary)),
    alertAdmin({
      key: `cron:${job}`,
      title: error ? summary : `${name}: ${summary}`,
      action:
        'Check this run in the Vercel logs (/api/cron/' +
        job +
        '). The job runs again at its next schedule.',
      details,
      error,
    }),
  ]);
}
