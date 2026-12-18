import { handleChargeRefunded as handle } from '@/app/api/webhooks/stripe/handlers/payment';
import { db } from '@/drizzle/db';
import { createUserNotification } from '@/lib/notifications/core';
import { syncRefundedAmounts } from '@/lib/payments/refund-sync';
import { redisManager } from '@/lib/redis/manager';
import { recordClientRefund } from '@/server/client-billing-details';
import type Stripe from 'stripe';

const mockReturning = jest.fn();
const mockSet = jest.fn();
const mockRetrievePaymentIntent = jest.fn();
const mockRetrieveCharge = jest.fn();
jest.mock('@/drizzle/db', () => ({
  db: {
    query: {
      PackPurchaseTable: { findFirst: jest.fn() },
      PaymentTransferTable: { findFirst: jest.fn() },
    },
    update: jest.fn(() => ({
      set: (values: unknown) => {
        mockSet(values);
        return { where: () => ({ returning: (...a: unknown[]) => mockReturning(...a) }) };
      },
    })),
  },
}));
jest.mock('@/lib/integrations/stripe', () => ({
  stripe: {
    paymentIntents: { retrieve: (...a: unknown[]) => mockRetrievePaymentIntent(...a) },
    charges: { retrieve: (...a: unknown[]) => mockRetrieveCharge(...a) },
  },
  withRetry: jest.fn(),
}));
jest.mock('@/lib/integrations/email/email-service');
jest.mock('@/lib/notifications/core', () => ({ createUserNotification: jest.fn() }));
jest.mock('@/lib/integrations/email/trigger');
// Keeps its own table: mocked so `db.update` below is only about the booking.
jest.mock('@/server/client-billing-details', () => ({ recordClientRefund: jest.fn() }));
// Same for the refunded amounts kept on the meeting / pack.
jest.mock('@/lib/payments/refund-sync', () => ({ syncRefundedAmounts: jest.fn() }));

let lastCharge: unknown;
/** Delivers the event; Stripe returns the same charge when it is read back. */
const handleChargeRefunded = (charge: Stripe.Charge) => {
  lastCharge = charge;
  return handle(charge);
};

const findPack = db.query.PackPurchaseTable.findFirst as unknown as jest.Mock;
const findTransfer = db.query.PaymentTransferTable.findFirst as unknown as jest.Mock;

const charge = (amountRefunded: number, refunded: boolean) =>
  ({
    id: 'ch_1',
    payment_intent: 'pi_1',
    amount: 8000,
    amount_refunded: amountRefunded,
    refunded,
  }) as unknown as Stripe.Charge;

describe('handleChargeRefunded', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    findPack.mockResolvedValue(undefined);
    findTransfer.mockResolvedValue(undefined);
    // Stripe's current charge; tests that need another state set it themselves.
    mockRetrieveCharge.mockImplementation(async () => lastCharge);
    mockReturning.mockResolvedValue([]);
  });

  it('leaves the booking valid on a partial refund', async () => {
    const partial = charge(2000, false);
    await handleChargeRefunded(partial);
    expect(db.update).not.toHaveBeenCalled();
    expect(findPack).not.toHaveBeenCalled();
    // The expert still sees what the client got back, on the invoice data.
    expect(recordClientRefund).toHaveBeenCalledWith(partial);
    expect(syncRefundedAmounts).toHaveBeenCalledWith('pi_1', 2000);
  });

  it('prorates the payout row of a normal (not discounted) booking after a partial refund', async () => {
    // €80 session, expert €68; the expert cancels and gives back half.
    findTransfer.mockResolvedValue({
      id: 5,
      amount: 6800,
      status: 'PENDING',
      paymentIntentId: 'pi_1',
    });
    mockRetrievePaymentIntent.mockResolvedValue({
      amount_received: 8000,
      metadata: { payment: JSON.stringify({ amount: '8000', expert: '6800' }) },
    });
    mockReturning.mockResolvedValue([]);
    await handleChargeRefunded({ ...charge(4000, false), transfer: 'tr_dest' } as Stripe.Charge);
    expect(mockSet).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 3400, platformFee: 600 }),
    );
    expect(mockSet).not.toHaveBeenCalledWith(
      expect.objectContaining({ stripePaymentStatus: 'refunded' }),
    );
  });

  it('acts on the charge as it is now, not on a late (older) event', async () => {
    findTransfer.mockResolvedValue({
      id: 5,
      amount: 6800,
      status: 'PENDING',
      paymentIntentId: 'pi_1',
    });
    mockRetrievePaymentIntent.mockResolvedValue({
      amount_received: 8000,
      metadata: { payment: JSON.stringify({ amount: '8000', expert: '6800' }) },
    });
    mockReturning.mockResolvedValue([]);
    // The first of two refunds (€20) arrives after the second (€40 total).
    const stale = { ...charge(2000, false), transfer: 'tr_dest' } as Stripe.Charge;
    mockRetrieveCharge.mockResolvedValue({ ...stale, amount_refunded: 4000 });
    await handle(stale);
    expect(syncRefundedAmounts).toHaveBeenCalledWith('pi_1', 4000);
    // €68 share × (€80 − €40) / €80, not × (€80 − €20) / €80 from the stale event.
    expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({ amount: 3400 }));
    expect(mockSet).not.toHaveBeenCalledWith(expect.objectContaining({ amount: 5100 }));
  });

  it('prorates from the checkout share, not from an already reduced row', async () => {
    // A second partial refund: the row already holds the share after the first.
    findTransfer.mockResolvedValue({
      id: 5,
      amount: 3400,
      status: 'PENDING',
      paymentIntentId: 'pi_1',
    });
    mockRetrievePaymentIntent.mockResolvedValue({
      amount_received: 8000,
      metadata: { payment: JSON.stringify({ amount: '8000', expert: '6800' }) },
    });
    mockReturning.mockResolvedValue([]);
    await handleChargeRefunded({ ...charge(6000, false), transfer: 'tr_dest' } as Stripe.Charge);
    expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({ amount: 1700 }));
  });

  it('marks the booking refunded on a full refund', async () => {
    mockReturning.mockResolvedValue([{ id: 'meeting-1' }]);
    await handleChargeRefunded(charge(8000, true));
    expect(db.update).toHaveBeenCalled();
  });

  it('rethrows database errors so Stripe retries', async () => {
    findPack.mockRejectedValue(new Error('neon timeout'));
    await expect(handleChargeRefunded(charge(8000, true))).rejects.toThrow('neon timeout');
  });

  it('treats amount_refunded equal to the amount as a full refund', async () => {
    await handleChargeRefunded(charge(8000, false));
    expect(findPack).toHaveBeenCalled();
  });

  it('moves the transfer to REFUNDED and notifies the expert once', async () => {
    findTransfer.mockResolvedValue({ id: 7, status: 'PENDING', expertClerkUserId: 'user_expert' });
    mockReturning
      .mockResolvedValueOnce([]) // meeting update
      .mockResolvedValueOnce([{ id: 7 }]); // transfer transition happened

    await handleChargeRefunded(charge(8000, true));

    expect(createUserNotification).toHaveBeenCalledTimes(1);
  });

  it('does not notify again when another delivery already refunded the transfer', async () => {
    findTransfer.mockResolvedValue({ id: 7, status: 'PENDING', expertClerkUserId: 'user_expert' });
    mockReturning.mockResolvedValueOnce([]).mockResolvedValueOnce([]); // no row changed

    await handleChargeRefunded(charge(8000, true));

    expect(createUserNotification).not.toHaveBeenCalled();
  });

  it('a failed expert notification does not fail the webhook', async () => {
    findTransfer.mockResolvedValue({ id: 7, status: 'PENDING', expertClerkUserId: 'user_expert' });
    mockReturning.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 7 }]);
    (createUserNotification as jest.Mock).mockRejectedValueOnce(new Error('novu down'));

    await expect(handleChargeRefunded(charge(8000, true))).resolves.toBeUndefined();
  });

  it('records the prorated share and flags the excess once after a partial refund of a discounted booking', async () => {
    // SET NX: true the first time a key is set, false after.
    const setKeys = new Set<string>();
    jest.spyOn(redisManager, 'setNx').mockImplementation(async (...args: unknown[]) => {
      const key = String(args[0]);
      return !setKeys.has(key) && Boolean(setKeys.add(key));
    });
    // €80 list, €10 code: €70 paid, expert raised to €68 at release (€10 of
    // the €12 fee refunded). Then half is refunded with reverse_transfer.
    const partial = {
      id: 'ch_1',
      payment_intent: 'pi_1',
      amount: 7000,
      amount_refunded: 3500,
      refunded: false,
      transfer: 'tr_dest',
    } as unknown as Stripe.Charge;
    findTransfer.mockResolvedValue({
      id: 101,
      amount: 6800,
      status: 'PAID_OUT',
      paymentIntentId: 'pi_1',
    });
    mockRetrievePaymentIntent.mockResolvedValue({
      amount_received: 7000,
      metadata: { payment: JSON.stringify({ amount: '8000', fee: '1200', expert: '6800' }) },
    });
    mockRetrieveCharge.mockResolvedValue({
      ...partial,
      transfer: { id: 'tr_dest', amount: 7000, amount_reversed: 3500, reversed: false },
      application_fee: { id: 'fee_1', amount: 1200, amount_refunded: 1200 },
    });

    await handleChargeRefunded(partial);
    await handleChargeRefunded(partial); // Stripe redelivery

    // Owed: half of €68 = €34 of the €35 kept; Eleva's fee €1.
    expect(mockSet).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 3400, platformFee: 100 }),
    );
    expect(mockSet).toHaveBeenCalledWith(
      expect.objectContaining({ stripeApplicationFeeAmount: 100 }),
    );
    // The expert holds €35: €1 over, alerted once.
    const alerts = (console.error as jest.Mock).mock.calls.filter((call) =>
      String(call[0]).includes('MANUAL RECOVERY'),
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0][0]).toContain('holds 100 more');
  });
});
