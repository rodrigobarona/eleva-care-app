import { db } from '@/drizzle/db';
import { MeetingTable, PackPurchaseTable } from '@/drizzle/schema';
import { packHoldEndsAt } from '@/lib/payments/daily-payout';
import { PAYOUT_COMPLAINT_WINDOW_HOURS } from '@/lib/payments/payout-timeline';
import { meetingHoldsSlot } from '@/lib/utils/server/meeting-slot';
import { and, eq, inArray, isNotNull, min } from 'drizzle-orm';

export type HeldPack = {
  id: string;
  paymentIntentId: string;
  currency: string;
  grossAmount: number | null;
  netAmount: number | null;
  refundedAmount: number;
};

/**
 * An expert's pack sales whose money is still held in their Stripe balance:
 * sold with the hold and its hold (see `packHoldEndsAt`) not over yet. A
 * cancelled pack stays held while a session booked with it still goes ahead.
 */
export async function listHeldPacks(expertClerkUserId: string, now: Date): Promise<HeldPack[]> {
  const packs = await db
    .select({
      id: PackPurchaseTable.id,
      paymentIntentId: PackPurchaseTable.stripePaymentIntentId,
      currency: PackPurchaseTable.currency,
      grossAmount: PackPurchaseTable.grossAmount,
      netAmount: PackPurchaseTable.netAmount,
      refundedAmount: PackPurchaseTable.refundedAmount,
      expiresAt: PackPurchaseTable.expiresAt,
      cancelledAt: PackPurchaseTable.cancelledAt,
    })
    .from(PackPurchaseTable)
    .where(
      and(
        eq(PackPurchaseTable.expertClerkUserId, expertClerkUserId),
        eq(PackPurchaseTable.payoutHeld, true),
        isNotNull(PackPurchaseTable.stripePaymentIntentId),
      ),
    );
  if (packs.length === 0) return [];

  const firstSessions = await db
    .select({ packPurchaseId: MeetingTable.packPurchaseId, endsAt: min(MeetingTable.endTime) })
    .from(MeetingTable)
    .where(
      and(
        inArray(
          MeetingTable.packPurchaseId,
          packs.map((pack) => pack.id),
        ),
        meetingHoldsSlot(),
      ),
    )
    .groupBy(MeetingTable.packPurchaseId);
  const firstSessionEnd = new Map(firstSessions.map((row) => [row.packPurchaseId, row.endsAt]));

  return packs
    .filter(
      (pack) =>
        packHoldEndsAt(
          {
            cancelledAt: pack.cancelledAt,
            firstSessionEndsAt: firstSessionEnd.get(pack.id) ?? null,
            expiresAt: pack.expiresAt,
          },
          PAYOUT_COMPLAINT_WINDOW_HOURS,
        ) > now.getTime(),
    )
    .map((pack) => ({
      id: pack.id,
      paymentIntentId: pack.paymentIntentId!,
      currency: pack.currency ?? 'eur',
      grossAmount: pack.grossAmount,
      netAmount: pack.netAmount,
      refundedAmount: pack.refundedAmount,
    }));
}
