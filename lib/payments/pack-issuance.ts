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
