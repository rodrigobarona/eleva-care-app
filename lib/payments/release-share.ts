import { db } from '@/drizzle/db';
import { MeetingTable, PaymentTransferTable } from '@/drizzle/schema';
import {
  PAYMENT_TRANSFER_STATUS_APPROVED,
  PAYMENT_TRANSFER_STATUS_PENDING,
  PAYMENT_TRANSFER_STATUS_READY,
} from '@/lib/constants/payment-transfers';
import { and, eq, inArray } from 'drizzle-orm';

import { TOP_UP_RUNNING_ELSEWHERE } from './expert-share';

const RELEASE_HELD = 'release_held';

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
  // The other job is releasing it right now: a note would go stale.
  if (reason === TOP_UP_RUNNING_ELSEWHERE) return;
  await db
    .update(PaymentTransferTable)
    .set({
      stripeErrorCode: RELEASE_HELD,
      stripeErrorMessage: reason,
      updated: new Date(),
    })
    .where(
      and(
        eq(PaymentTransferTable.id, paymentTransferId),
        // Another job may have just released it: never mark a released row.
        inArray(PaymentTransferTable.status, [
          PAYMENT_TRANSFER_STATUS_PENDING,
          PAYMENT_TRANSFER_STATUS_READY,
          PAYMENT_TRANSFER_STATUS_APPROVED,
        ]),
      ),
    );
}

/** Clears an earlier hold note once the release goes ahead. */
export async function clearReleaseHold(transfer: {
  id: number;
  stripeErrorCode: string | null;
}): Promise<void> {
  if (transfer.stripeErrorCode !== RELEASE_HELD) return;
  await db
    .update(PaymentTransferTable)
    .set({ stripeErrorCode: null, stripeErrorMessage: null, updated: new Date() })
    .where(
      and(
        eq(PaymentTransferTable.id, transfer.id),
        eq(PaymentTransferTable.stripeErrorCode, RELEASE_HELD),
      ),
    );
}
