import { stripe } from '@/lib/integrations/stripe';
import {
  refundConflictingBooking,
  refundDoubleBooking,
  refundUnfulfilledBooking,
} from '@/lib/payments/refunds';

jest.mock('@/lib/integrations/stripe', () => ({
  stripe: {
    refunds: { create: jest.fn(), list: jest.fn() },
    paymentIntents: { retrieve: jest.fn() },
  },
}));

const createRefund = stripe.refunds.create as unknown as jest.Mock;
const listRefunds = stripe.refunds.list as unknown as jest.Mock;
const retrievePaymentIntent = stripe.paymentIntents.retrieve as unknown as jest.Mock;

function paymentIntentWithCharge(refunded: boolean) {
  return { id: 'pi_1', latest_charge: { id: 'ch_1', refunded, amount: 8000 } };
}

describe('booking refunds', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    retrievePaymentIntent.mockResolvedValue(paymentIntentWithCharge(false));
    listRefunds.mockResolvedValue({ data: [] });
    createRefund.mockResolvedValue({ id: 're_new', amount: 8000, status: 'succeeded' });
  });

  it('reverses the expert transfer and the platform fee, with an idempotency key', async () => {
    const result = await refundUnfulfilledBooking({
      paymentIntentId: 'pi_1',
      reason: 'duplicate',
      idempotencyKey: 'key-1',
    });

    expect(createRefund).toHaveBeenCalledTimes(1);
    expect(createRefund).toHaveBeenCalledWith(
      {
        payment_intent: 'pi_1',
        reason: 'duplicate',
        reverse_transfer: true,
        refund_application_fee: true,
      },
      { idempotencyKey: 'key-1' },
    );
    expect(result).toMatchObject({ alreadyRefunded: false, reversedExpertShare: true });
  });

  it('does not refund again when the charge is already fully refunded', async () => {
    retrievePaymentIntent.mockResolvedValue(paymentIntentWithCharge(true));
    listRefunds.mockResolvedValue({
      data: [
        { id: 're_failed', status: 'failed' },
        { id: 're_done', status: 'succeeded', amount: 8000 },
      ],
    });

    const result = await refundUnfulfilledBooking({
      paymentIntentId: 'pi_1',
      reason: 'duplicate',
      idempotencyKey: 'key-1',
    });

    expect(createRefund).not.toHaveBeenCalled();
    expect(result).toMatchObject({ alreadyRefunded: true, refund: { id: 're_done' } });
  });

  it('treats an in-progress refund covering the charge (e.g. Multibanco) as refunded', async () => {
    listRefunds.mockResolvedValue({
      data: [{ id: 're_mb', status: 'requires_action', amount: 8000 }],
    });

    const result = await refundUnfulfilledBooking({
      paymentIntentId: 'pi_1',
      reason: 'duplicate',
      idempotencyKey: 'key-1',
    });

    expect(createRefund).not.toHaveBeenCalled();
    expect(result).toMatchObject({ alreadyRefunded: true, refund: { id: 're_mb' } });
  });

  it('still refunds when only part of the charge was refunded', async () => {
    listRefunds.mockResolvedValue({ data: [{ id: 're_part', status: 'succeeded', amount: 2000 }] });

    await refundUnfulfilledBooking({
      paymentIntentId: 'pi_1',
      reason: 'duplicate',
      idempotencyKey: 'k',
    });

    expect(createRefund).toHaveBeenCalledTimes(1);
  });

  it('refunds from the platform balance when the reversal fails', async () => {
    createRefund
      .mockRejectedValueOnce(
        Object.assign(new Error('Insufficient funds in the connected account'), {
          type: 'StripeInvalidRequestError',
          rawType: 'invalid_request_error',
          code: 'insufficient_funds',
        }),
      )
      .mockResolvedValueOnce({ id: 're_platform', amount: 8000, status: 'succeeded' });

    const result = await refundUnfulfilledBooking({
      paymentIntentId: 'pi_1',
      reason: 'duplicate',
      idempotencyKey: 'key-1',
    });

    expect(createRefund).toHaveBeenCalledTimes(2);
    const [fallbackParams, fallbackOptions] = createRefund.mock.calls[1];
    expect(fallbackParams).not.toHaveProperty('reverse_transfer');
    expect(fallbackParams).toMatchObject({
      payment_intent: 'pi_1',
      metadata: { expert_share_reversal: 'failed_platform_covered' },
    });
    expect(fallbackOptions).toEqual({ idempotencyKey: 'key-1:platform' });
    expect(result).toMatchObject({ reversedExpertShare: false, refund: { id: 're_platform' } });
  });

  it('treats charge_already_refunded as success and returns the existing refund', async () => {
    retrievePaymentIntent
      .mockResolvedValueOnce(paymentIntentWithCharge(false))
      .mockResolvedValueOnce(paymentIntentWithCharge(true));
    listRefunds.mockResolvedValue({ data: [{ id: 're_race', status: 'succeeded' }] });
    createRefund.mockRejectedValueOnce(
      Object.assign(new Error('Charge has already been refunded.'), {
        code: 'charge_already_refunded',
      }),
    );

    const result = await refundUnfulfilledBooking({
      paymentIntentId: 'pi_1',
      reason: 'duplicate',
      idempotencyKey: 'key-1',
    });

    expect(createRefund).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ alreadyRefunded: true, refund: { id: 're_race' } });
  });

  it('rethrows transient Stripe errors instead of making Eleva pay', async () => {
    createRefund.mockRejectedValueOnce(
      Object.assign(new Error('Request timed out'), { type: 'StripeConnectionError' }),
    );

    await expect(
      refundUnfulfilledBooking({
        paymentIntentId: 'pi_1',
        reason: 'duplicate',
        idempotencyKey: 'k',
      }),
    ).rejects.toThrow('Request timed out');
    expect(createRefund).toHaveBeenCalledTimes(1);
  });

  it('rethrows idempotency conflicts instead of making Eleva pay', async () => {
    createRefund.mockRejectedValueOnce(
      Object.assign(
        new Error('Keys for idempotent requests can only be used with the same parameters'),
        {
          type: 'StripeIdempotencyError',
          rawType: 'idempotency_error',
        },
      ),
    );

    await expect(
      refundUnfulfilledBooking({
        paymentIntentId: 'pi_1',
        reason: 'duplicate',
        idempotencyKey: 'k',
      }),
    ).rejects.toThrow('idempotent');
    expect(createRefund).toHaveBeenCalledTimes(1);
  });

  it('throws when neither refund works, so the webhook is retried', async () => {
    createRefund.mockRejectedValue(
      Object.assign(new Error('stripe down'), { type: 'StripeInvalidRequestError' }),
    );

    await expect(
      refundUnfulfilledBooking({
        paymentIntentId: 'pi_1',
        reason: 'duplicate',
        idempotencyKey: 'k',
      }),
    ).rejects.toThrow('stripe down');
  });

  it('conflict refunds use one stable key per payment and full refund metadata', async () => {
    await refundConflictingBooking({
      paymentIntent: { id: 'pi_9', amount: 8000 },
      reason: 'Expert blocked this date after your booking was made',
      conflictType: 'expert_blocked_date',
    });

    const [params, options] = createRefund.mock.calls[0];
    expect(params).toMatchObject({
      payment_intent: 'pi_9',
      reason: 'requested_by_customer',
      reverse_transfer: true,
      refund_application_fee: true,
      metadata: { conflict_type: 'expert_blocked_date', refund_percentage: '100' },
    });
    expect(params).not.toHaveProperty('amount');
    expect(options).toEqual({ idempotencyKey: 'conflict-refund:pi_9:expert_blocked_date' });
  });

  it('double-booking refunds reverse the transfer with their own key', async () => {
    await refundDoubleBooking('pi_7');

    const [params, options] = createRefund.mock.calls[0];
    expect(params).toMatchObject({
      payment_intent: 'pi_7',
      reason: 'duplicate',
      reverse_transfer: true,
      refund_application_fee: true,
    });
    expect(options).toEqual({ idempotencyKey: 'double-booking-refund:pi_7' });
  });
});
