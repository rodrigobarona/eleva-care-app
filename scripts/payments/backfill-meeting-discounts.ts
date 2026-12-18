/**
 * Copies, for bookings made before the app kept them, each paid session's
 * price before a discount (`meetings.list_amount`) and the promotion code the
 * client used (`meetings.discount_code`) from Stripe, so the earnings page
 * can show the discount.
 *
 *   pnpm tsx --env-file=.env.local scripts/payments/backfill-meeting-discounts.ts            # dry run (default)
 *   pnpm tsx --env-file=.env.local scripts/payments/backfill-meeting-discounts.ts --apply    # write
 *
 * Read-only towards Stripe. Needs the columns from
 * scripts/sql/2026-12-18-meeting-discounts.sql. Safe to run again: only
 * meetings without a list amount are looked at.
 */
import Stripe from 'stripe';

import { STRIPE_CONFIG } from '../../config/stripe';
import { chooseAppDatabase } from '../invoicing/app-database';

async function main() {
  const apply = process.argv.includes('--apply');
  console.log(`Database: ${chooseAppDatabase()}`);
  // Loaded after the database is chosen: drizzle/db connects when imported.
  const { and, eq, isNotNull, isNull } = await import('drizzle-orm');
  const { db } = await import('../../drizzle/db');
  const { MeetingTable } = await import('../../drizzle/schema');
  const { parsePaymentMetadata } = await import('../../lib/payments/expert-share');
  console.log(apply ? 'Copying (writing)…' : 'Dry run: nothing is written. Add --apply to write.');

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY ?? '', {
    apiVersion: STRIPE_CONFIG.API_VERSION as Stripe.LatestApiVersion,
  });

  const meetings = await db
    .select({
      id: MeetingTable.id,
      paymentIntentId: MeetingTable.stripePaymentIntentId,
      sessionId: MeetingTable.stripeSessionId,
      paid: MeetingTable.stripeAmount,
    })
    .from(MeetingTable)
    .where(and(isNotNull(MeetingTable.stripePaymentIntentId), isNull(MeetingTable.listAmount)));

  const totals = { meetings: meetings.length, withList: 0, discounted: 0, withCode: 0, failed: 0 };
  for (const meeting of meetings) {
    try {
      const paymentIntent = await stripe.paymentIntents.retrieve(meeting.paymentIntentId!);
      const { listAmount } = parsePaymentMetadata(paymentIntent);
      if (listAmount === null) continue;
      totals.withList += 1;

      let discountCode: string | null = null;
      const paid = meeting.paid ?? paymentIntent.amount;
      if (listAmount > paid) {
        totals.discounted += 1;
        if (meeting.sessionId) {
          const session = await stripe.checkout.sessions.retrieve(meeting.sessionId, {
            expand: ['discounts.promotion_code'],
          });
          const promotionCode = session.discounts?.find((d) => d.promotion_code)?.promotion_code;
          discountCode =
            promotionCode && typeof promotionCode !== 'string' ? promotionCode.code : null;
          if (discountCode) totals.withCode += 1;
        }
      }

      if (apply) {
        await db
          .update(MeetingTable)
          .set({ listAmount, discountCode, updatedAt: new Date() })
          .where(and(eq(MeetingTable.id, meeting.id), isNull(MeetingTable.listAmount)));
      }
    } catch (error) {
      totals.failed += 1;
      console.error(`Meeting ${meeting.id}:`, error instanceof Error ? error.message : error);
    }
  }
  console.log(totals);
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
