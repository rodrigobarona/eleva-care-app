import {
  STRIPE_PAYMENT_STATUS_NO_PAYMENT_REQUIRED,
  STRIPE_PAYMENT_STATUS_PAID,
} from '@/lib/constants/payment-statuses';

/**
 * A session pack (and its free-session code) may only be issued once the
 * buyer's money is in: card checkouts complete as 'paid'; a 100% discount
 * completes as 'no_payment_required'. A Multibanco voucher completes as
 * 'unpaid' and is issued later, on checkout.session.async_payment_succeeded.
 */
export function canIssuePack(paymentStatus: string | null | undefined): boolean {
  return (
    paymentStatus === STRIPE_PAYMENT_STATUS_PAID ||
    paymentStatus === STRIPE_PAYMENT_STATUS_NO_PAYMENT_REQUIRED
  );
}

/**
 * A session checkout the client paid nothing for (a pack code covered it).
 * Stripe reports these as 'no_payment_required' or, depending on how the
 * Checkout Session was set up, as 'paid' with a total of 0: both redeem a
 * pack session.
 */
export function isZeroAmountCheckout(session: {
  amount_total: number | null;
  payment_status: string | null;
}): boolean {
  return session.amount_total === 0 && canIssuePack(session.payment_status);
}
