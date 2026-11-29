import { db } from '@/drizzle/db';
import { MeetingTable, PaymentTransferTable } from '@/drizzle/schema';
import { eq } from 'drizzle-orm';

/**
 * Database side of releasing a discounted session (see expert-share.ts).
 */

/**
 * Records the expert's real share on the payout row (and Eleva's fee on the
 * meeting, which the earnings page reads) when it differs from what was
 * saved, e.g. rows saved before Eleva funded discounts or after a partial
 * refund. Returns the amount the payout should use.
 */
export async function recordReleasedShare(
  transfer: { id: number; paymentIntentId: string; amount: number },
  release: { targetAmount: number; keptGrossAmount: number },
): Promise<number> {
  if (release.targetAmount === transfer.amount) return transfer.amount;

  const platformFee = Math.max(release.keptGrossAmount - release.targetAmount, 0);
  await db
    .update(PaymentTransferTable)
    .set({ amount: release.targetAmount, platformFee, updated: new Date() })
    .where(eq(PaymentTransferTable.id, transfer.id));
  await db
    .update(MeetingTable)
    .set({ stripeApplicationFeeAmount: platformFee, updatedAt: new Date() })
    .where(eq(MeetingTable.stripePaymentIntentId, transfer.paymentIntentId));
  return release.targetAmount;
}

/**
 * Notes on the row why a release is waiting (visible to admins), without
 * using a retry: holds are Eleva-side or temporary, not the expert's failure.
 */
export async function recordReleaseHold(paymentTransferId: number, reason: string): Promise<void> {
  await db
    .update(PaymentTransferTable)
    .set({
      stripeErrorCode: 'release_held',
      stripeErrorMessage: reason,
      updated: new Date(),
    })
    .where(eq(PaymentTransferTable.id, paymentTransferId));
}
