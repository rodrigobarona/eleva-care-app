import { stripe } from '@/lib/integrations/stripe';
import { refundUnfulfilledBooking } from '@/lib/payments/refunds';

jest.mock('@/lib/integrations/stripe', () => ({
  stripe: { refunds: { create: jest.fn() } },
}));

const createRefund = stripe.refunds.create as unknown as jest.Mock;

describe('refundUnfulfilledBooking', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    createRefund.mockResolvedValue({ id: 're_1', amount: 8000, status: 'succeeded' });
  });

  it('reverses the expert transfer and the platform fee, with an idempotency key', async () => {
    await refundUnfulfilledBooking({
      paymentIntentId: 'pi_123',
      reason: 'duplicate',
      idempotencyKey: 'double-booking-refund:pi_123',
    });

    expect(createRefund).toHaveBeenCalledWith(
      {
        payment_intent: 'pi_123',
        reason: 'duplicate',
        reverse_transfer: true,
        refund_application_fee: true,
      },
      { idempotencyKey: 'double-booking-refund:pi_123' },
    );
  });

  it('passes metadata through and never sets a partial amount', async () => {
    await refundUnfulfilledBooking({
      paymentIntentId: 'pi_456',
      reason: 'requested_by_customer',
      idempotencyKey: 'conflict-refund:pi_456',
      metadata: { conflict_type: 'expert_blocked_date' },
    });

    const [params] = createRefund.mock.calls[0];
    expect(params).toMatchObject({
      payment_intent: 'pi_456',
      reverse_transfer: true,
      refund_application_fee: true,
      metadata: { conflict_type: 'expert_blocked_date' },
    });
    expect(params).not.toHaveProperty('amount');
  });
});
