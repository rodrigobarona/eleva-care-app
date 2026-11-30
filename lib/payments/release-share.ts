import { db } from '@/drizzle/db';
import { MeetingTable, PaymentTransferTable } from '@/drizzle/schema';
import {
  ACTIVE_PAYMENT_TRANSFER_STATUSES,
  PAYMENT_TRANSFER_STATUS_COMPLETED,
} from '@/lib/constants/payment-transfers';
import { and, eq, inArray, isNull } from 'drizzle-orm';

import { TOP_UP_RUNNING_ELSEWHERE } from './expert-share';

const RELEASE_HELD = 'release_held';

/**
 * Database side of releasing a session's money to the expert (see
 * expert-share.ts for discounted sessions).
 *
 * A refund or dispute can land while the release job runs. Every write here
 * only touches rows still waiting for release (PENDING, READY, APPROVED), so
 * the job never turns a refunded or disputed session back into a paid one.
 */

/**
 * Re-reads the row just before money moves: false once a refund, a dispute
 * or another run has changed it since the job listed it.
 */
export async function isStillReleasable(paymentTransferId: number): Promise<boolean> {
  const row = await db.query.PaymentTransferTable.findFirst({
    where: eq(PaymentTransferTable.id, paymentTransferId),
    columns: { status: true, transferId: true },
  });
  return Boolean(
    row &&
      !row.transferId &&
      (ACTIVE_PAYMENT_TRANSFER_STATUSES as readonly string[]).includes(row.status),
  );
}

/**
 * Marks the row released with its Stripe transfer. False when a refund or
 * dispute changed the row meanwhile (the caller must alert: money moved for
 * a session that is no longer payable).
 */
export async function markReleased(
  paymentTransferId: number,
  transferId: string,
): Promise<boolean> {
  const updated = await db
    .update(PaymentTransferTable)
    .set({ status: PAYMENT_TRANSFER_STATUS_COMPLETED, transferId, updated: new Date() })
    .where(
      and(
        eq(PaymentTransferTable.id, paymentTransferId),
        isNull(PaymentTransferTable.transferId),
        inArray(PaymentTransferTable.status, [...ACTIVE_PAYMENT_TRANSFER_STATUSES]),
      ),
    )
    .returning({ id: PaymentTransferTable.id });
  return updated.length > 0;
}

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
        inArray(PaymentTransferTable.status, [...ACTIVE_PAYMENT_TRANSFER_STATUSES]),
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
