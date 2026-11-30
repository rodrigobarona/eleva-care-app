import { qstash } from '@/config/qstash';
import { Client } from '@upstash/qstash';
import { isValidCron } from 'cron-validator';

/**
 * Keeps the QStash cron schedules in line with `config/qstash.ts`, the one
 * place they are defined.
 *
 * Safe by design (the old version ran after every build and deleted every
 * schedule on the account, re-creating them against whichever URL that build
 * had, so a preview or local build could repoint production crons):
 * - it only runs when someone asks for it (`pnpm qstash:sync` or the admin
 *   route), never during a build;
 * - it previews by default and changes nothing until `apply` is set;
 * - each job has a fixed schedule id, so syncing updates schedules in place;
 * - it only removes schedules that call our own `/api/cron/` routes but
 *   aren't in the config (leftovers, duplicates, or ones aimed at previews);
 * - it refuses to point schedules anywhere but production unless told to.
 */

/** Where production crons must run. */
export const PRODUCTION_APP_URL = 'https://eleva.care';

const SCHEDULE_ID_PREFIX = 'eleva-';
const CRON_PATH = '/api/cron/';

export type ScheduleAction = 'create' | 'update' | 'unchanged' | 'delete';

export type ScheduleChange = {
  action: ScheduleAction;
  scheduleId: string;
  destination: string;
  cron: string;
  /** What changed, for updates. */
  reason?: string;
};

export type SyncResult = {
  baseUrl: string;
  applied: boolean;
  changes: ScheduleChange[];
  errors: Array<{ scheduleId: string; error: string }>;
};

type DesiredSchedule = { scheduleId: string; destination: string; cron: string };

/** The schedules `config/qstash.ts` asks for, against `baseUrl`. */
export function desiredSchedules(baseUrl: string): DesiredSchedule[] {
  return Object.values(qstash.schedules).map((job) => {
    if (!isValidCron(job.cron)) throw new Error(`Invalid cron "${job.cron}" for ${job.endpoint}`);
    if (!job.endpoint.startsWith(CRON_PATH)) {
      throw new Error(`Scheduled endpoint ${job.endpoint} must be under ${CRON_PATH}`);
    }
    return {
      // e.g. eleva-process-expert-transfers
      scheduleId: `${SCHEDULE_ID_PREFIX}${job.endpoint.slice(CRON_PATH.length)}`,
      destination: `${baseUrl}${job.endpoint}`,
      cron: job.cron,
    };
  });
}

type ExistingSchedule = { scheduleId: string; destination: string; cron: string; retries?: number };

/** Works out what to create, update and delete, without calling QStash. */
export function planScheduleSync(
  existing: ExistingSchedule[],
  desired: DesiredSchedule[],
  retries: number,
): ScheduleChange[] {
  const existingById = new Map(existing.map((schedule) => [schedule.scheduleId, schedule]));
  const desiredIds = new Set(desired.map((schedule) => schedule.scheduleId));

  const changes: ScheduleChange[] = desired.map((schedule) => {
    const current = existingById.get(schedule.scheduleId);
    if (!current) return { action: 'create', ...schedule };
    const reasons = [
      current.destination !== schedule.destination && `destination ${current.destination}`,
      current.cron !== schedule.cron && `cron ${current.cron}`,
      current.retries !== undefined && current.retries !== retries && `retries ${current.retries}`,
    ].filter(Boolean);
    return reasons.length
      ? { action: 'update', ...schedule, reason: `was ${reasons.join(', ')}` }
      : { action: 'unchanged', ...schedule };
  });

  // Anything else calling one of our cron routes is a leftover or a duplicate.
  for (const schedule of existing) {
    let path: string;
    try {
      path = new URL(schedule.destination).pathname;
    } catch {
      continue;
    }
    if (path.startsWith(CRON_PATH) && !desiredIds.has(schedule.scheduleId)) {
      changes.push({
        action: 'delete',
        scheduleId: schedule.scheduleId,
        destination: schedule.destination,
        cron: schedule.cron,
      });
    }
  }
  return changes;
}

/**
 * Compares QStash with the config and, with `apply`, makes them match.
 * Throws when QStash isn't configured or the target isn't production
 * (unless `allowNonProduction`).
 */
export async function syncQStashSchedules({
  apply = false,
  baseUrl = PRODUCTION_APP_URL,
  allowNonProduction = false,
}: {
  apply?: boolean;
  baseUrl?: string;
  allowNonProduction?: boolean;
} = {}): Promise<SyncResult> {
  const token = process.env.QSTASH_TOKEN;
  if (!token) throw new Error('QSTASH_TOKEN is not set');

  const normalizedBaseUrl = baseUrl.replace(/\/+$/, '');
  if (normalizedBaseUrl !== PRODUCTION_APP_URL && !allowNonProduction) {
    throw new Error(
      `Refusing to point schedules at ${normalizedBaseUrl}: production crons must call ${PRODUCTION_APP_URL}.`,
    );
  }

  const client = new Client({ token });
  const existing = await client.schedules.list();
  const changes = planScheduleSync(
    existing.map((schedule) => ({
      scheduleId: schedule.scheduleId,
      destination: schedule.destination,
      cron: schedule.cron,
      retries: schedule.retries,
    })),
    desiredSchedules(normalizedBaseUrl),
    qstash.defaultRetries,
  );

  const result: SyncResult = { baseUrl: normalizedBaseUrl, applied: apply, changes, errors: [] };
  if (!apply) return result;

  for (const change of changes) {
    try {
      if (change.action === 'create' || change.action === 'update') {
        // A fixed scheduleId makes create an upsert.
        await client.schedules.create({
          scheduleId: change.scheduleId,
          destination: change.destination,
          cron: change.cron,
          retries: qstash.defaultRetries,
          // Signed by QStash; the API key too (as the old schedules did), so
          // jobs still authorize if signature checks are misconfigured.
          headers: {
            'x-qstash-request': 'true',
            ...(process.env.CRON_API_KEY ? { 'x-api-key': process.env.CRON_API_KEY } : {}),
          },
        });
      } else if (change.action === 'delete') {
        await client.schedules.delete(change.scheduleId);
      }
    } catch (error) {
      result.errors.push({
        scheduleId: change.scheduleId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return result;
}

/** One line per change, for scripts and logs. */
export function describeSyncResult(result: SyncResult): string {
  const lines = result.changes.map(
    (change) =>
      `${change.action.padEnd(9)} ${change.scheduleId}  ${change.cron.padEnd(14)} ${change.destination}${
        change.reason ? `  (${change.reason})` : ''
      }`,
  );
  const pending = result.changes.filter((change) => change.action !== 'unchanged').length;
  lines.push(
    result.applied
      ? `Applied ${pending} change(s) against ${result.baseUrl}, ${result.errors.length} error(s).`
      : `${pending} change(s) needed against ${result.baseUrl}. Nothing changed (preview).`,
  );
  for (const error of result.errors) lines.push(`ERROR ${error.scheduleId}: ${error.error}`);
  return lines.join('\n');
}
