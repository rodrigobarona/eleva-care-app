import { handleChargeRefunded } from '@/app/api/webhooks/stripe/handlers/payment';
import { db } from '@/drizzle/db';
import { createUserNotification } from '@/lib/notifications/core';
import type Stripe from 'stripe';

const mockReturning = jest.fn();
jest.mock('@/drizzle/db', () => ({
  db: {
    query: {
      PackPurchaseTable: { findFirst: jest.fn() },
      PaymentTransferTable: { findFirst: jest.fn() },
    },
    update: jest.fn(() => ({
      set: () => ({ where: () => ({ returning: (...a: unknown[]) => mockReturning(...a) }) }),
    })),
  },
}));
jest.mock('@/lib/integrations/stripe', () => ({ stripe: {}, withRetry: jest.fn() }));
jest.mock('@/lib/payments/expert-share', () => ({
  reverseDiscountTopUps: jest.fn().mockResolvedValue(0),
}));
jest.mock('@/lib/integrations/novu/email-service');
jest.mock('@/lib/notifications/core', () => ({ createUserNotification: jest.fn() }));
jest.mock('@/lib/integrations/novu/utils');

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
    mockReturning.mockResolvedValue([]);
  });

  it('leaves the booking valid on a partial refund', async () => {
    await handleChargeRefunded(charge(2000, false));
    expect(db.update).not.toHaveBeenCalled();
    expect(findPack).not.toHaveBeenCalled();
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
});
