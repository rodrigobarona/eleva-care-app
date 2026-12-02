/**
 * Reads Eleva's service-fee invoices (series ELEVA) from TOConline and stores
 * them in the app, each attached to its session or pack sale. Experts already
 * invoiced also get their invoice details copied from TOConline, to be
 * confirmed by an admin.
 *
 *   pnpm tsx --env-file=.env.local scripts/invoicing/import-toconline-invoices.ts            # dry run (default)
 *   pnpm tsx --env-file=.env.local scripts/invoicing/import-toconline-invoices.ts --apply    # write
 *   … --link "FT ELEVA/5=ch_…"    # attach an invoice that names no usable Stripe id (charge or PaymentIntent)
 *
 * Read-only towards TOConline and Stripe (GET requests). Writes only to
 * `platform_fee_invoices` and `expert_billing_profiles`, and never overwrites
 * details that are already there. Safe to run again: the second run reports
 * 0 added. Needs the tables from scripts/sql/2026-12-02-fee-invoices.sql.
 *
 * Admin → Invoices has a button that runs the same import.
 */
import { runFeeInvoiceImport } from '../../server/invoicing/import';

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const links: Record<string, string> = {};
  args.forEach((arg, index) => {
    if (arg !== '--link') return;
    const value = args[index + 1] ?? '';
    const separator = value.lastIndexOf('=');
    const stripeId = value.slice(separator + 1).trim();
    if (separator < 1 || !/^(?:ch|py|pi)_[A-Za-z0-9]+$/.test(stripeId)) {
      throw new Error(`--link expects "<invoice number>=<Stripe charge or PaymentIntent id>"`);
    }
    links[value.slice(0, separator).trim()] = stripeId;
  });
  // The app's own database (drizzle/db.ts reads DATABASE_URL): worth a look before writing.
  let database = 'not set';
  try {
    database = new URL(process.env.DATABASE_URL ?? '').host;
  } catch {
    // Reported as "not set".
  }
  console.log(`Database: ${database}`);
  console.log(
    apply ? 'Importing (writing)…' : 'Dry run: nothing is written. Add --apply to write.',
  );

  const result = await runFeeInvoiceImport({ apply, links });

  console.log(`Invoices in TOConline:       ${result.found}`);
  console.log(`New to the app:              ${result.added}`);
  console.log(`Dropped (no expert any more): ${result.removed}`);
  console.log(`Attached to a session:       ${result.forSessions}`);
  console.log(`Attached to a pack sale:     ${result.forPacks}`);
  console.log(`Not attached to a payment:   ${result.unlinked.length}`);
  for (const number of result.unlinked) console.log(`  - ${number}`);
  console.log(`Skipped:                     ${result.skipped.length}`);
  for (const item of result.skipped) console.log(`  - ${item.documentNo}: ${item.reason}`);
  console.log(`Invoice details copied:      ${result.profilesAdded}`);
  if (result.warnings.length > 0) {
    console.log('Warnings:');
    for (const warning of result.warnings) console.log(`  - ${warning}`);
  }
}

main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    console.error('Import failed:', error instanceof Error ? error.message : error);
    process.exit(1);
  });
