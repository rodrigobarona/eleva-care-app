#!/usr/bin/env tsx
/**
 * Syncs the QStash cron schedules with `config/qstash.ts`.
 *
 *   pnpm qstash:sync            # preview: shows what would change, changes nothing
 *   pnpm qstash:sync --apply    # makes QStash match the config
 *
 * Schedules always point at production (https://eleva.care). To aim them
 * elsewhere on purpose (a separate QStash account for staging):
 *   pnpm qstash:sync --apply --base-url=https://staging.example --allow-non-production
 *
 * Needs QSTASH_TOKEN (e.g. `vercel env pull` for production). This used to run
 * after every build and delete every schedule; it now only runs when asked.
 */
import * as dotenv from 'dotenv';
import {
  describeSyncResult,
  PRODUCTION_APP_URL,
  syncQStashSchedules,
} from '@/lib/integrations/qstash/schedules';

dotenv.config({ path: ['.env.local', '.env'] });

function argValue(name: string) {
  const prefix = `--${name}=`;
  return process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
}

async function main() {
  const apply = process.argv.includes('--apply');
  const result = await syncQStashSchedules({
    apply,
    baseUrl: argValue('base-url') ?? PRODUCTION_APP_URL,
    allowNonProduction: process.argv.includes('--allow-non-production'),
  });
  console.log(describeSyncResult(result));
  if (!apply) console.log('Run again with --apply to make these changes.');
  if (result.errors.length > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
