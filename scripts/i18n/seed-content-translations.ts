/**
 * Seeds Eleva's automatic translations of expert content (profiles, events,
 * session packs) and categories from scripts/i18n/content-translations.json
 * into each row's `translations` jsonb (shape: lib/i18n/content.ts).
 *
 *   pnpm tsx --env-file=.env.local scripts/i18n/seed-content-translations.ts            # dry run (default)
 *   pnpm tsx --env-file=.env.local scripts/i18n/seed-content-translations.ts --apply    # write
 *   … --file path/to/other.json                                                         # other input
 *
 * Rules:
 * - Validates everything first (ids exist, locales/fields valid, original not
 *   empty, length limits, Markdown structure matches the original line by
 *   line). Any error aborts — nothing is written.
 * - Each locale is written as `{ ...fields, status: 'auto' }`, merged into the
 *   row's existing `translations` (other locales untouched).
 * - A locale whose stored status is 'edited' (written or checked by the
 *   expert) is never overwritten — also enforced in the UPDATE's WHERE, so a
 *   concurrent edit between the dry run and the write is safe.
 * - Idempotent: a locale already holding exactly the same auto translation is
 *   left alone; re-running after --apply reports 0 changes.
 */
import { neon } from '@neondatabase/serverless';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  CATEGORY_TRANSLATABLE_FIELDS,
  CONTENT_LOCALES,
  EVENT_TRANSLATABLE_FIELDS,
  isContentLocale,
  PACK_TRANSLATABLE_FIELDS,
  PROFILE_TRANSLATABLE_FIELDS,
} from '../../lib/i18n/content';
import { PACK_FIELD_MAX_LENGTHS } from '../../schema/packs';
import { PROFILE_FIELD_MAX_LENGTHS } from '../../schema/profile';

type Section = 'profiles' | 'events' | 'packs' | 'categories';
type LocaleEntry = Record<string, string>;
type Input = Record<Section, Record<string, Record<string, LocaleEntry>>>;

interface TableConfig {
  table: string;
  fields: readonly string[];
  maxLengths: Record<string, number>;
  /** Expert content: locales are checked against the owner's offered languages. */
  expert: boolean;
  /** SELECT returning id, the original fields, translations, content_locale, languages. */
  select: string;
}

const TABLES: Record<Section, TableConfig> = {
  profiles: {
    table: 'profiles',
    fields: PROFILE_TRANSLATABLE_FIELDS,
    maxLengths: { ...PROFILE_FIELD_MAX_LENGTHS },
    expert: true,
    select: `SELECT p.id, p."firstName" || ' ' || p."lastName" AS label,
                    p.headline, p."shortBio", p."longBio", p.translations,
                    p.content_locale, p.languages
             FROM profiles p`,
  },
  events: {
    table: 'events',
    fields: EVENT_TRANSLATABLE_FIELDS,
    maxLengths: {},
    expert: true,
    select: `SELECT e.id, coalesce(p."firstName" || ' ' || p."lastName", e."clerkUserId") || ' — ' || e.name AS label,
                    e.name, e.description, e.translations,
                    p.content_locale, p.languages
             FROM events e LEFT JOIN profiles p ON p."clerkUserId" = e."clerkUserId"`,
  },
  packs: {
    table: 'session_packs',
    fields: PACK_TRANSLATABLE_FIELDS,
    maxLengths: { ...PACK_FIELD_MAX_LENGTHS },
    expert: true,
    select: `SELECT s.id, coalesce(p."firstName" || ' ' || p."lastName", s.clerk_user_id) || ' — ' || s.name AS label,
                    s.name, s.description, s.translations,
                    p.content_locale, p.languages
             FROM session_packs s LEFT JOIN profiles p ON p."clerkUserId" = s.clerk_user_id`,
  },
  categories: {
    table: 'categories',
    fields: CATEGORY_TRANSLATABLE_FIELDS,
    maxLengths: {},
    expert: false,
    select: `SELECT c.id, c.name AS label, c.name, c.description, c.translations,
                    'en'::text AS content_locale, NULL::text[] AS languages
             FROM categories c`,
  },
};

const SECTIONS = Object.keys(TABLES) as Section[];

// ---------------------------------------------------------------- validation

/** The Markdown "shape" of a line: everything except the words. */
function lineShape(line: string) {
  const indent = /^\s*/.exec(line)?.[0].length ?? 0;
  const body = line.trim();
  const marker = /^(#{1,6}\s|>\s?|[-*+]\s|\d+[.)]\s)/.exec(body)?.[0].trim() ?? '';
  const bold = (body.match(/\*\*/g) ?? []).length;
  const italic = (body.replace(/\*\*/g, '').match(/\*/g) ?? []).length - (marker === '*' ? 1 : 0);
  const trailingBackslashes = /\\*$/.exec(body)?.[0].length ?? 0;
  const links = (body.match(/\]\(/g) ?? []).length;
  return { blank: body === '', indent, marker, bold, italic, trailingBackslashes, links };
}

function urls(text: string): string[] {
  return (text.match(/https?:\/\/[^\s)>\]]+/g) ?? []).sort();
}

/** Differences between the Markdown structure of `original` and `translated`. */
function markdownDiffs(original: string, translated: string): string[] {
  const a = original.trim().split('\n');
  const b = translated.trim().split('\n');
  if (a.length !== b.length) return [`line count ${a.length} → ${b.length}`];
  const diffs: string[] = [];
  a.forEach((line, i) => {
    const x = lineShape(line);
    const y = lineShape(b[i]);
    for (const key of Object.keys(x) as (keyof typeof x)[]) {
      if (x[key] !== y[key]) diffs.push(`line ${i + 1}: ${key} ${x[key]} → ${y[key]}`);
    }
  });
  if (urls(original).join() !== urls(translated).join()) diffs.push('URLs differ');
  return diffs;
}

interface DbRow {
  id: string;
  label: string;
  translations: Record<string, Record<string, string> | undefined> | null;
  content_locale: string | null;
  languages: string[] | null;
  [field: string]: unknown;
}

interface Change {
  section: Section;
  id: string;
  label: string;
  locale: string;
  kind: 'new' | 'update';
  value: Record<string, string>;
}

function sameEntry(a: unknown, b: Record<string, string>): boolean {
  if (!a || typeof a !== 'object') return false;
  const x = a as Record<string, unknown>;
  const keys = new Set([...Object.keys(x), ...Object.keys(b)]);
  for (const key of keys) if (x[key] !== b[key]) return false;
  return true;
}

// ---------------------------------------------------------------------- main

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const fileArg = args.indexOf('--file');
  const file = resolve(fileArg >= 0 ? args[fileArg + 1] : 'scripts/i18n/content-translations.json');

  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const sql = neon(url);

  const input = JSON.parse(readFileSync(file, 'utf8')) as Input;
  const errors: string[] = [];
  const warnings: string[] = [];
  const changes: Change[] = [];
  const summary: Record<string, Record<string, Record<string, number>>> = {};
  const bump = (section: Section, locale: string, key: string) => {
    summary[section] ??= {};
    summary[section][locale] ??= { new: 0, update: 0, unchanged: 0, 'skip-edited': 0 };
    summary[section][locale][key] += 1;
  };

  for (const key of Object.keys(input)) {
    if (!SECTIONS.includes(key as Section)) errors.push(`unknown section "${key}"`);
  }

  for (const section of SECTIONS) {
    const config = TABLES[section];
    const rows = (await sql(config.select)) as DbRow[];
    const byId = new Map(rows.map((row) => [row.id, row]));
    const entries = input[section] ?? {};

    for (const [id, locales] of Object.entries(entries)) {
      const row = byId.get(id);
      const where = `${section}/${id}`;
      if (!row) {
        errors.push(`${where}: no such row`);
        continue;
      }
      const sourceLocale = row.content_locale ?? 'en';

      for (const [locale, entry] of Object.entries(locales)) {
        const at = `${where} (${row.label}) [${locale}]`;
        if (!isContentLocale(locale)) {
          errors.push(`${at}: invalid locale (expected one of ${CONTENT_LOCALES.join(', ')})`);
          continue;
        }
        if (locale === sourceLocale) {
          errors.push(`${at}: same as the content's own language (${sourceLocale})`);
          continue;
        }
        if (config.expert) {
          if (!row.languages) warnings.push(`${at}: owner has no profile; languages unknown`);
          else if (!row.languages.includes(locale))
            warnings.push(
              `${at}: owner doesn't offer this language (${row.languages.join(',')}) — stored but not shown`,
            );
        }

        const value: Record<string, string> = {};
        for (const [field, text] of Object.entries(entry)) {
          if (field === 'status') {
            errors.push(`${at}: "status" must not be in the input (the seed sets it)`);
            continue;
          }
          if (!config.fields.includes(field)) {
            errors.push(`${at}: unknown field "${field}"`);
            continue;
          }
          if (typeof text !== 'string' || text.trim() === '') {
            errors.push(`${at}.${field}: empty translation`);
            continue;
          }
          const original = row[field];
          if (typeof original !== 'string' || original.trim() === '') {
            errors.push(`${at}.${field}: original is empty — omit this field`);
            continue;
          }
          const max = config.maxLengths[field];
          if (max && text.length > max)
            errors.push(`${at}.${field}: ${text.length} > ${max} chars`);
          for (const diff of markdownDiffs(original, text)) {
            errors.push(`${at}.${field}: Markdown ${diff}`);
          }
          if (text.trim() === original.trim())
            warnings.push(`${at}.${field}: identical to the original`);
          const ratio = text.length / original.trim().length;
          if (original.length > 40 && (ratio < 0.7 || ratio > 1.6))
            warnings.push(`${at}.${field}: length ratio ${ratio.toFixed(2)} vs original`);
          value[field] = text.trim();
        }
        if (Object.keys(value).length === 0) continue;

        // Fields the original has but the input doesn't translate.
        for (const field of config.fields) {
          const original = row[field];
          if (typeof original === 'string' && original.trim() !== '' && !(field in value))
            warnings.push(`${at}: "${field}" not translated`);
        }

        const desired = { ...value, status: 'auto' };
        const existing = row.translations?.[locale];
        if (existing?.status === 'edited') bump(section, locale, 'skip-edited');
        else if (sameEntry(existing, desired)) bump(section, locale, 'unchanged');
        else {
          const kind = existing ? 'update' : 'new';
          bump(section, locale, kind);
          changes.push({ section, id, label: row.label, locale, kind, value: desired });
        }
      }
    }

    // Coverage: rows in the DB the input doesn't mention.
    const missing = rows.filter((row) => !(row.id in entries));
    for (const row of missing) warnings.push(`${section}/${row.id} (${row.label}): not in input`);
  }

  // ------------------------------------------------------------------ report
  console.log(`Input: ${file}`);
  console.log(`Mode:  ${apply ? 'APPLY' : 'dry run (pass --apply to write)'}\n`);
  console.log('Per table / locale:');
  for (const [section, locales] of Object.entries(summary)) {
    for (const [locale, counts] of Object.entries(locales)) {
      const parts = Object.entries(counts).map(([k, v]) => `${k}=${v}`);
      console.log(`  ${section.padEnd(10)} ${locale}  ${parts.join('  ')}`);
    }
  }
  if (changes.length) {
    console.log(`\nWould ${apply ? 'write' : 'write (dry run)'} ${changes.length} locale entries:`);
    for (const change of changes) {
      const preview = Object.entries(change.value)
        .filter(([k]) => k !== 'status')
        .map(([k, v]) => `${k}="${v.replace(/\s+/g, ' ').slice(0, 60)}${v.length > 60 ? '…' : ''}"`)
        .join(' ');
      console.log(
        `  [${change.kind}] ${change.section} ${change.label} [${change.locale}] ${preview}`,
      );
    }
  } else {
    console.log('\nNothing to change.');
  }
  if (warnings.length) {
    console.log(`\nWarnings (${warnings.length}):`);
    for (const warning of warnings) console.log(`  - ${warning}`);
  }
  if (errors.length) {
    console.log(`\nErrors (${errors.length}) — nothing written:`);
    for (const error of errors) console.log(`  ✗ ${error}`);
    process.exit(1);
  }
  console.log('\nValidation passed.');

  if (!apply || changes.length === 0) return;

  // ------------------------------------------------------------------- write
  let written = 0;
  let skipped = 0;
  for (const change of changes) {
    const { table } = TABLES[change.section];
    const result = (await sql(
      `UPDATE ${table}
          SET translations = jsonb_set(coalesce(translations, '{}'::jsonb), ARRAY[$2::text], $3::jsonb, true)
        WHERE id = $1
          AND coalesce(translations -> $2 ->> 'status', '') <> 'edited'
        RETURNING id`,
      [change.id, change.locale, JSON.stringify(change.value)],
    )) as { id: string }[];
    if (result.length) written += 1;
    else {
      skipped += 1;
      console.log(
        `  skipped (edited meanwhile): ${change.section} ${change.label} [${change.locale}]`,
      );
    }
  }
  console.log(`\nWrote ${written} locale entries${skipped ? `, skipped ${skipped}` : ''}.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
