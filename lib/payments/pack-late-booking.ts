import { db } from '@/drizzle/db';
import { PackPurchaseTable } from '@/drizzle/schema';
import { alertAdmin } from '@/lib/monitoring/admin-alert';
import { eq } from 'drizzle-orm';

/**
 * Called by the webhook right after it links a pack-code session to its
 * pack. Reads the pack's status again (never the copy read before linking):
 * if the expert cancelled the pack meanwhile, the cancellation didn't see
 * this session (its refund may have counted it as unused), so an admin
 * decides. The cancellation checks for sessions linked before it finished
 * (see `reportLatePackBookings` in server/cancellations.ts): together they
 * report every order of the two. Never throws.
 */
export async function alertIfPackCancelledAfterBooking({
  packPurchaseId,
  meetingId,
  checkoutSessionId,
}: {
  packPurchaseId: string;
  meetingId: string;
  checkoutSessionId: string;
}): Promise<boolean> {
  try {
    const pack = await db.query.PackPurchaseTable.findFirst({
      where: eq(PackPurchaseTable.id, packPurchaseId),
      columns: { status: true },
    });
    if (pack?.status !== 'cancelled') return false;
    await alertAdmin({
      key: `pack-booking-after-cancellation:${meetingId}`,
      title: 'A session was booked with a pack code after the pack was cancelled',
      action:
        "Ask the expert whether the session goes ahead. If not, cancel it from Bookings with no refund (the pack refund may already have paid it back: check the pack's refund in Stripe). If it does, decide whether to recover its share.",
      details: { packPurchaseId, meetingId, checkoutSessionId },
    });
    return true;
  } catch (error) {
    console.error(`Could not check pack ${packPurchaseId} after booking ${meetingId}:`, error);
    return false;
  }
}
