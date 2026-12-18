/**
 * Links sessions booked with a pack code before bookings kept their pack
 * (`meetings.pack_purchase_id`), so experts can cancel and refund them and
 * cancelling a pack also lists them. Also raises `redemptions_used` where it
 * missed sessions (pack-code checkouts reported as 'paid' weren't counted).
 *
 *   pnpm tsx --env-file=.env.local scripts/payments/backfill-meeting-pack-links.ts            # dry run (default)
 *   pnpm tsx --env-file=.env.local scripts/payments/backfill-meeting-pack-links.ts --apply    # write
 *
 * Read-only towards Stripe (the checkout's promotion code says which pack
 * paid). Needs the columns from scripts/sql/2026-12-18-expert-cancellations.sql.
 * Safe to run again: only unlinked meetings are looked at.
 */
import Stripe from 'stripe';

import { STRIPE_CONFIG } from '../../config/stripe';
import { chooseAppDatabase } from '../invoicing/app-database';

async function main() {
  const apply = process.argv.includes('--apply');
  console.log(`Database: ${chooseAppDatabase()}`);
  // Loaded after the database is chosen: drizzle/db connects when imported.
  const { and, eq, isNotNull, isNull, or, sql } = await import('drizzle-orm');
  const { db } = await import('../../drizzle/db');
  const { MeetingTable, PackPurchaseTable } = await import('../../drizzle/schema');
  const { meetingHoldsSlot } = await import('../../lib/utils/server/meeting-slot');
  console.log(apply ? 'Linking (writing)…' : 'Dry run: nothing is written. Add --apply to write.');

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY ?? '', {
    apiVersion: STRIPE_CONFIG.API_VERSION as Stripe.LatestApiVersion,
  });

  // Pack-code bookings: a checkout but no payment of their own.
  const candidates = await db
    .select({ id: MeetingTable.id, sessionId: MeetingTable.stripeSessionId })
    .from(MeetingTable)
    .where(
      and(
        isNull(MeetingTable.packPurchaseId),
        isNull(MeetingTable.stripePaymentIntentId),
        isNotNull(MeetingTable.stripeSessionId),
        or(isNull(MeetingTable.stripeAmount), eq(MeetingTable.stripeAmount, 0)),
      ),
    );

  const packs = await db
    .select({ id: PackPurchaseTable.id, promotionCodeId: PackPurchaseTable.stripePromotionCodeId })
    .from(PackPurchaseTable)
    .where(isNotNull(PackPurchaseTable.stripePromotionCodeId));
  const packByPromotionCode = new Map(packs.map((pack) => [pack.promotionCodeId, pack.id]));

  const totals = { candidates: candidates.length, linked: 0, notPack: 0, failed: 0 };
  const touchedPacks = new Set<string>();
  for (const meeting of candidates) {
    try {
      const session = await stripe.checkout.sessions.retrieve(meeting.sessionId!, {
        expand: ['discounts'],
      });
      const promotionCodeIds = (session.discounts ?? [])
        .map((discount) =>
          typeof discount.promotion_code === 'string'
            ? discount.promotion_code
            : discount.promotion_code?.id,
        )
        .filter(Boolean);
      const packId = promotionCodeIds.map((id) => packByPromotionCode.get(id!)).find(Boolean);
      if (!packId) {
        totals.notPack += 1;
        continue;
      }
      totals.linked += 1;
      touchedPacks.add(packId);
      if (apply) {
        await db
          .update(MeetingTable)
          .set({ packPurchaseId: packId, updatedAt: new Date() })
          .where(and(eq(MeetingTable.id, meeting.id), isNull(MeetingTable.packPurchaseId)));
      }
    } catch (error) {
      totals.failed += 1;
      console.error(`Meeting ${meeting.id}:`, error instanceof Error ? error.message : error);
    }
  }

  // Sessions the redemption counter missed.
  let countersRaised = 0;
  for (const packId of touchedPacks) {
    const [{ booked }] = await db
      .select({ booked: sql<number>`count(*)`.mapWith(Number) })
      .from(MeetingTable)
      .where(and(eq(MeetingTable.packPurchaseId, packId), meetingHoldsSlot()));
    if (!apply) continue;
    const raised = await db
      .update(PackPurchaseTable)
      .set({
        redemptionsUsed: sql`LEAST(${booked}, ${PackPurchaseTable.maxRedemptions})`,
        status: sql`CASE WHEN ${PackPurchaseTable.status} = 'active' AND ${booked} >= ${PackPurchaseTable.maxRedemptions} THEN 'fully_redeemed'::pack_purchase_status ELSE ${PackPurchaseTable.status} END`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(PackPurchaseTable.id, packId),
          sql`${PackPurchaseTable.redemptionsUsed} < ${booked}`,
        ),
      )
      .returning({ id: PackPurchaseTable.id });
    countersRaised += raised.length;
  }

  console.log({ ...totals, packs: touchedPacks.size, countersRaised });
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
