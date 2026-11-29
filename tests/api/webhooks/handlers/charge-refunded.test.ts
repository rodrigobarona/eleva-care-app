import { handleChargeRefunded } from '@/app/api/webhooks/stripe/handlers/payment';
import { db } from '@/drizzle/db';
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
jest.mock('@/lib/integrations/novu/email-service');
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
});
