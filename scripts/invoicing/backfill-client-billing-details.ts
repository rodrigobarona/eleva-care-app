/**
 * Copies, for payments made before the app kept them, what each client gave
 * at checkout for their invoice (tax number, name on the payment, billing
 * address) from Stripe into `client_billing_details`.
 *
 *   pnpm tsx --env-file=.env.local scripts/invoicing/backfill-client-billing-details.ts            # dry run (default)
 *   pnpm tsx --env-file=.env.local scripts/invoicing/backfill-client-billing-details.ts --apply    # write
 *
 * Read-only towards Stripe. Writes only to `client_billing_details`, and only
 * for payments of sessions and pack sales the app knows. Safe to run again:
 * rows are refreshed with what Stripe holds. Needs the table from
 * scripts/sql/2026-12-02-client-billing-details.sql. Prints totals only.
 */
import Stripe from 'stripe';

import { STRIPE_CONFIG } from '../../config/stripe';
import { clientBillingDetailsFromCheckout } from '../../lib/payments/client-billing-details';
import { chooseAppDatabase } from './app-database';

async function main() {
  const apply = process.argv.includes('--apply');
  console.log(`Database: ${chooseAppDatabase()}`);
  // Loaded after the database is chosen: drizzle/db connects when imported.
  const { isNotNull } = await import('drizzle-orm');
  const { db } = await import('../../drizzle/db');
  const { MeetingTable, PackPurchaseTable } = await import('../../drizzle/schema');
  const { saveClientBillingDetails, syncClientRefundedAmount } = await import(
    '../../server/client-billing-details'
  );
  console.log(apply ? 'Copying (writing)…' : 'Dry run: nothing is written. Add --apply to write.');

  // Sessions and pack sales both keep the id of the checkout they were paid at.
  const [meetings, packs] = await Promise.all([
    db
      .select({ id: MeetingTable.stripeSessionId })
      .from(MeetingTable)
      .where(isNotNull(MeetingTable.stripeSessionId)),
    db
      .select({ id: PackPurchaseTable.stripeSessionId })
      .from(PackPurchaseTable)
      .where(isNotNull(PackPurchaseTable.stripeSessionId)),
  ]);
  const known = new Set([...meetings, ...packs].map((row) => row.id));

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY ?? '', {
    apiVersion: STRIPE_CONFIG.API_VERSION as Stripe.LatestApiVersion,
  });
  const totals = {
    checkouts: 0,
    paid: 0,
    known: 0,
    withTaxNumber: 0,
    withAddress: 0,
    withName: 0,
    refunded: 0,
  };
  const sessions = stripe.checkout.sessions.list({
    limit: 100,
    status: 'complete',
    // The charge says what was refunded since.
    expand: ['data.payment_intent.latest_charge'],
  });
  for await (const session of sessions) {
    totals.checkouts += 1;
    // Null unless something was charged (not a pack-code booking or an unpaid voucher).
    const details = clientBillingDetailsFromCheckout(session);
    if (!details) continue;
    totals.paid += 1;
    if (!known.has(details.checkoutSessionId)) continue;
    totals.known += 1;
    if (details.taxId) totals.withTaxNumber += 1;
    if (details.addressLine1) totals.withAddress += 1;
    if (details.billingName) totals.withName += 1;
    const intent = typeof session.payment_intent === 'object' ? session.payment_intent : null;
    const charge = typeof intent?.latest_charge === 'object' ? intent.latest_charge : null;
    const refunded = charge?.amount_refunded ?? 0;
    if (refunded > 0) totals.refunded += 1;
    if (apply) {
      await saveClientBillingDetails(details);
      // The total Stripe gave with this very listing: no second request per payment.
      if (details.paymentIntentId) {
        await syncClientRefundedAmount(details.paymentIntentId, async () => refunded);
      }
    }
  }

  console.log(`Completed checkouts in Stripe:         ${totals.checkouts}`);
  console.log(`  where something was charged:         ${totals.paid}`);
  console.log(`  for a session or pack the app knows: ${totals.known}`);
  console.log(`    with a tax number:                 ${totals.withTaxNumber}`);
  console.log(`    with a billing address:            ${totals.withAddress}`);
  console.log(`    with a name on the payment:        ${totals.withName}`);
  console.log(`    refunded, in part or in full:      ${totals.refunded}`);
  console.log(`Checkouts the app knows (sessions + packs): ${known.size}`);
}

main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    console.error('Backfill failed:', error instanceof Error ? error.message : error);
    process.exit(1);
  });
