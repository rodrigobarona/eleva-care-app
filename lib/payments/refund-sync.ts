import { db } from '@/drizzle/db';
import { MeetingTable, PackPurchaseTable } from '@/drizzle/schema';
import { stripe } from '@/lib/integrations/stripe';
import { and, eq, ne } from 'drizzle-orm';

/**
 * Saves what the client got back on the meeting or pack paid with this
 * PaymentIntent (Stripe is the record). Sessions booked with a pack code
 * have no PaymentIntent of their own and are left alone. Returns the amount.
 */
export async function syncRefundedAmounts(
  paymentIntentId: string,
  amountRefunded?: number,
): Promise<number | null> {
  let refunded = amountRefunded;
  if (refunded === undefined) {
    const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId, {
      expand: ['latest_charge'],
    });
    const charge = paymentIntent.latest_charge;
    if (!charge || typeof charge === 'string') return null;
    refunded = charge.amount_refunded;
  }
  await db
    .update(MeetingTable)
    .set({ refundedAmount: refunded, updatedAt: new Date() })
    .where(
      and(
        eq(MeetingTable.stripePaymentIntentId, paymentIntentId),
        ne(MeetingTable.refundedAmount, refunded),
      ),
    );
  await db
    .update(PackPurchaseTable)
    .set({ refundedAmount: refunded, updatedAt: new Date() })
    .where(
      and(
        eq(PackPurchaseTable.stripePaymentIntentId, paymentIntentId),
        ne(PackPurchaseTable.refundedAmount, refunded),
      ),
    );
  return refunded;
}
