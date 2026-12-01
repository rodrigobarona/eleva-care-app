/**
 * Read-only dump of the content that needs translating (profiles, events,
 * session packs, categories). Writes JSON to the path given as argv[2]
 * (default: stdout). SELECTs only.
 *
 *   pnpm tsx --env-file=.env.local scripts/i18n/dump-content.ts out.json
 */
import { neon } from '@neondatabase/serverless';
import { writeFileSync } from 'node:fs';

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const sql = neon(url);

  const [profiles, events, packs, categories] = await Promise.all([
    sql`SELECT id, "clerkUserId", "firstName", "lastName", published, headline, "shortBio", "longBio",
               languages, content_locale, translations
        FROM profiles ORDER BY "firstName", "lastName"`,
    sql`SELECT id, "clerkUserId", name, description, "isActive", translations
        FROM events ORDER BY "clerkUserId", "order", name`,
    sql`SELECT id, clerk_user_id, event_id, name, description, is_active, translations
        FROM session_packs ORDER BY clerk_user_id, name`,
    sql`SELECT id, name, description, "parentId", translations
        FROM categories ORDER BY "parentId" NULLS FIRST, name`,
  ]);

  const out = JSON.stringify({ profiles, events, packs, categories }, null, 2);
  if (process.argv[2]) {
    writeFileSync(process.argv[2], out);
    console.log(
      `profiles=${profiles.length} events=${events.length} packs=${packs.length} categories=${categories.length} → ${process.argv[2]}`,
    );
  } else {
    console.log(out);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
