import { db } from '@/drizzle/db';
import { ClientBillingDetailsTable } from '@/drizzle/schema';
import { alertAdmin } from '@/lib/monitoring/admin-alert';
import {
  type CheckoutSessionBilling,
  type ClientBillingDetails,
  clientBillingDetailsFromCheckout,
  type StoredClientBillingDetails,
} from '@/lib/payments/client-billing-details';
import { eq, inArray } from 'drizzle-orm';

/**
 * Saves (or refreshes) the billing details of one paid Checkout. What was
 * refunded since is left as it is: a checkout event can arrive again later.
 */
export async function saveClientBillingDetails(details: ClientBillingDetails): Promise<void> {
  const { checkoutSessionId, paymentIntentId, ...fields } = details;
  const values = { stripePaymentIntentId: paymentIntentId, ...fields };
  await db
    .insert(ClientBillingDetailsTable)
    .values({ stripeCheckoutSessionId: checkoutSessionId, ...values })
    .onConflictDoUpdate({
      target: ClientBillingDetailsTable.stripeCheckoutSessionId,
      set: { ...values, updatedAt: new Date() },
    });
}

/**
 * Keeps the client's billing details from a Checkout Session event. Called
 * by the Stripe webhook after the booking itself is handled, and written so
 * it can never fail a payment: whatever goes wrong is reported and swallowed
 * (the details stay in Stripe and can be copied again with
 * scripts/invoicing/backfill-client-billing-details.ts).
 */
export async function recordClientBillingDetails(session: CheckoutSessionBilling): Promise<void> {
  try {
    const details = clientBillingDetailsFromCheckout(session);
    if (details) await saveClientBillingDetails(details);
  } catch (error) {
    // Without this row the expert sees no "Invoice data" on the session.
    await alertAdmin({
      // One alert per checkout: each one has to be copied again.
      key: `client-billing-details-not-saved:${session?.id ?? 'unknown'}`,
      title: "A client's invoice data was not saved after their payment",
      action:
        'Run scripts/invoicing/backfill-client-billing-details.ts --apply to copy it from Stripe.',
      details: { checkoutSessionId: session?.id },
      error,
    }).catch(() => {});
  }
}

/** Sets what has been refunded so far on the checkout a payment belongs to. */
export async function setClientRefundedAmount(
  paymentIntentId: string,
  amountRefunded: number,
): Promise<void> {
  await db
    .update(ClientBillingDetailsTable)
    .set({ amountRefunded: Math.max(0, amountRefunded) })
    .where(eq(ClientBillingDetailsTable.stripePaymentIntentId, paymentIntentId));
}

/**
 * Keeps the refunded amount in step with Stripe, so the "Invoice data" window
 * shows what the client got back. Called by the refund webhook and, like the
 * function above, never allowed to fail it.
 */
export async function recordClientRefund(charge: {
  id?: string;
  payment_intent?: string | { id: string } | null;
  amount_refunded?: number | null;
}): Promise<void> {
  try {
    const intent = charge?.payment_intent;
    const paymentIntentId = typeof intent === 'string' ? intent : intent?.id;
    if (!paymentIntentId) return;
    await setClientRefundedAmount(paymentIntentId, charge.amount_refunded ?? 0);
  } catch (error) {
    await alertAdmin({
      key: `client-billing-details-refund-not-saved:${charge?.id ?? 'unknown'}`,
      title: "A refund was not recorded on a client's invoice data",
      action:
        'Run scripts/invoicing/backfill-client-billing-details.ts --apply to copy it from Stripe.',
      details: { chargeId: charge?.id },
      error,
    }).catch(() => {});
  }
}

/**
 * The saved details of some checkouts, by Checkout Session id. Pass only the
 * checkouts of the signed-in expert's own sessions and packs: this is where
 * each expert is kept to their own clients' data.
 */
export async function loadClientBillingDetails(
  checkoutSessionIds: Array<string | null | undefined>,
): Promise<Map<string, StoredClientBillingDetails>> {
  const ids = [...new Set(checkoutSessionIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return new Map();

  const rows = await db
    .select()
    .from(ClientBillingDetailsTable)
    .where(inArray(ClientBillingDetailsTable.stripeCheckoutSessionId, ids));
  return new Map(
    rows.map((row) => [
      row.stripeCheckoutSessionId,
      {
        checkoutSessionId: row.stripeCheckoutSessionId,
        paymentIntentId: row.stripePaymentIntentId,
        amountTotal: row.amountTotal,
        amountRefunded: row.amountRefunded,
        currency: row.currency,
        taxId: row.taxId,
        billingName: row.billingName,
        addressLine1: row.addressLine1,
        addressLine2: row.addressLine2,
        postcode: row.postcode,
        city: row.city,
        region: row.region,
        country: row.country,
      },
    ]),
  );
}
