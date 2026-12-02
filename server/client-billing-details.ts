import { STRIPE_CONFIG } from '@/config/stripe';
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
import Stripe from 'stripe';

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

/** What has been refunded on a payment so far, in cents; null when it can't be told. */
export type RefundReader = (paymentIntentId: string) => Promise<number | null>;

let stripeClient: Stripe | null = null;

/**
 * True for a payment this Stripe account doesn't hold. The refund handlers
 * also run for events about an expert's own (connected) account, whose
 * payments the platform can't look up: nothing to record there, and nothing
 * to alert about.
 */
export function isUnknownToStripe(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { statusCode, code } = error as { statusCode?: unknown; code?: unknown };
  return statusCode === 404 || code === 'resource_missing';
}

const readRefundedFromStripe: RefundReader = async (paymentIntentId) => {
  stripeClient ??= new Stripe(process.env.STRIPE_SECRET_KEY ?? '', {
    apiVersion: STRIPE_CONFIG.API_VERSION as Stripe.LatestApiVersion,
  });
  try {
    const intent = await stripeClient.paymentIntents.retrieve(paymentIntentId, {
      expand: ['latest_charge'],
    });
    const charge = intent.latest_charge;
    return charge && typeof charge === 'object' ? charge.amount_refunded : null;
  } catch (error) {
    if (isUnknownToStripe(error)) return null;
    throw error;
  }
};

/**
 * Brings the refunded amount of a payment in step with Stripe. It stores the
 * total Stripe holds now, never the one an event carried: events can arrive
 * out of order, and a refund that fails lowers the total again.
 */
export async function syncClientRefundedAmount(
  paymentIntentId: string,
  readRefunded: RefundReader = readRefundedFromStripe,
): Promise<void> {
  const refunded = await readRefunded(paymentIntentId);
  if (refunded === null) return;
  await db
    .update(ClientBillingDetailsTable)
    .set({ amountRefunded: Math.max(0, refunded) })
    .where(eq(ClientBillingDetailsTable.stripePaymentIntentId, paymentIntentId));
}

/** Reports a refunded amount that could not be brought up to date. Never throws. */
async function alertRefundNotSaved(paymentIntentId: string, error: unknown): Promise<void> {
  await alertAdmin({
    key: `client-billing-details-refund-not-saved:${paymentIntentId}`,
    title: "A refund was not recorded on a client's invoice data",
    action:
      'Run scripts/invoicing/backfill-client-billing-details.ts --apply to copy it from Stripe.',
    details: { paymentIntentId },
    error,
  }).catch(() => {});
}

/**
 * Keeps the client's billing details from a Checkout Session event. Called
 * by the Stripe webhook after the booking itself is handled, and written so
 * it can never fail a payment: whatever goes wrong is reported and swallowed
 * (the details stay in Stripe and can be copied again with
 * scripts/invoicing/backfill-client-billing-details.ts).
 */
export async function recordClientBillingDetails(
  session: CheckoutSessionBilling,
  readRefunded: RefundReader = readRefundedFromStripe,
): Promise<void> {
  let paymentIntentId: string | null = null;
  try {
    const details = clientBillingDetailsFromCheckout(session);
    if (!details) return;
    await saveClientBillingDetails(details);
    paymentIntentId = details.paymentIntentId;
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
    return;
  }

  // A refund can be handled before this row existed, and found nothing to
  // update then: pick it up now.
  if (!paymentIntentId) return;
  try {
    await syncClientRefundedAmount(paymentIntentId, readRefunded);
  } catch (error) {
    await alertRefundNotSaved(paymentIntentId, error);
  }
}

/**
 * Keeps the refunded amount in step with Stripe after a refund event, so the
 * "Invoice data" window shows what the client got back. Like the function
 * above, it is never allowed to fail the webhook that calls it.
 */
export async function recordClientRefund(
  payment: { payment_intent?: string | { id: string } | null } | null | undefined,
  readRefunded: RefundReader = readRefundedFromStripe,
): Promise<void> {
  const intent = payment?.payment_intent;
  const paymentIntentId = typeof intent === 'string' ? intent : intent?.id;
  if (!paymentIntentId) return;
  try {
    await syncClientRefundedAmount(paymentIntentId, readRefunded);
  } catch (error) {
    await alertRefundNotSaved(paymentIntentId, error);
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
