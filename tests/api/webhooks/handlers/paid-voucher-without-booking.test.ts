import { handlePaidVoucherWithoutBooking } from '@/app/api/webhooks/stripe/handlers/payment';
import { refundUnfulfilledBooking } from '@/lib/payments/refunds';
import type Stripe from 'stripe';

jest.mock('@/lib/payments/refunds', () => ({
  refundUnfulfilledBooking: jest.fn(),
  refundConflictingBooking: jest.fn(),
}));
jest.mock('@/drizzle/db', () => ({
  db: { query: { UserTable: { findFirst: jest.fn().mockResolvedValue(null) } } },
}));
jest.mock('@/lib/integrations/stripe', () => ({ stripe: {}, withRetry: jest.fn() }));
jest.mock('@/lib/integrations/novu/email-service');
jest.mock('@/lib/integrations/novu/utils');

const refund = refundUnfulfilledBooking as unknown as jest.Mock;
const HOUR = 60 * 60;

function voucher(paidHoursAgo: number) {
  const created = Math.floor(Date.now() / 1000) - paidHoursAgo * HOUR;
  return {
    paymentIntent: {
      id: 'pi_mb',
      amount: 8000,
      created,
      metadata: {},
    } as unknown as Stripe.PaymentIntent,
    charge: { created } as Stripe.Charge,
  };
}

const meetingData = {
  expert: 'user_expert',
  guest: 'guest@example.com',
  guestName: 'Guest',
  start: '2026-12-10T10:00:00.000Z',
};

describe('handlePaidVoucherWithoutBooking', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
    refund.mockResolvedValue({ refund: { id: 're_1', amount: 8000 }, alreadyRefunded: false });
  });

  it('asks Stripe to retry while the payment is recent (the checkout handler may still book it)', async () => {
    const { paymentIntent, charge } = voucher(1);
    await expect(
      handlePaidVoucherWithoutBooking(paymentIntent, charge, meetingData),
    ).rejects.toThrow('has no booking yet');
    expect(refund).not.toHaveBeenCalled();
  });

  it('refunds in full once the retry window has passed', async () => {
    const { paymentIntent, charge } = voucher(7);
    await handlePaidVoucherWithoutBooking(paymentIntent, charge, meetingData);
    expect(refund).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentIntentId: 'pi_mb',
        idempotencyKey: 'paid-without-booking:pi_mb',
      }),
    );
  });

  it('does nothing more when the payment was already refunded', async () => {
    refund.mockResolvedValue({ refund: { id: 're_1', amount: 8000 }, alreadyRefunded: true });
    const { paymentIntent, charge } = voucher(7);
    await expect(
      handlePaidVoucherWithoutBooking(paymentIntent, charge, meetingData),
    ).resolves.toBeUndefined();
  });
});
