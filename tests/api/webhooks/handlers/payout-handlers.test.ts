import { handlePayoutFailed, handlePayoutPaid } from '@/app/api/webhooks/stripe/handlers/payout';
import { db } from '@/drizzle/db';
import { triggerWorkflow } from '@/lib/integrations/novu';
import type Stripe from 'stripe';

const mockReturning = jest.fn();
const mockSet = jest.fn((_values: unknown) => ({
  where: () => ({ returning: (...args: unknown[]) => mockReturning(...args) }),
}));
const mockSelectLimit = jest.fn();

jest.mock('@/drizzle/db', () => {
  const chain = {
    from: () => chain,
    innerJoin: () => chain,
    where: () => chain,
    limit: () => ({
      then: (fn: (rows: unknown[]) => unknown) => Promise.resolve(fn(mockSelectLimit())),
    }),
  };
  return {
    db: {
      query: { UserTable: { findFirst: jest.fn() } },
      update: jest.fn(() => ({ set: (values: unknown) => mockSet(values) })),
      select: () => chain,
    },
  };
});
jest.mock('@/lib/integrations/novu', () => ({ triggerWorkflow: jest.fn() }));

const findUser = db.query.UserTable.findFirst as unknown as jest.Mock;

const payout = {
  id: 'po_1',
  amount: 13600,
  currency: 'eur',
  destination: 'ba_bank_1',
  arrival_date: Math.floor(new Date('2026-12-07T00:00:00Z').getTime() / 1000),
  failure_message: 'Bank account closed',
} as unknown as Stripe.Payout;

describe('payout handlers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    findUser.mockResolvedValue({ clerkUserId: 'user_expert', email: 'pat@example.com' });
    mockSelectLimit.mockReturnValue([]);
    mockReturning.mockResolvedValue([]);
  });

  it('paid: finds the expert by Connect account and records the payout on its sessions', async () => {
    mockReturning.mockResolvedValueOnce([{ paymentIntentId: 'pi_a' }, { paymentIntentId: 'pi_b' }]);

    await handlePayoutPaid(payout, 'acct_expert');

    expect(findUser).toHaveBeenCalled();
    expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({ status: 'PAID_OUT' }));
    expect(mockSet).toHaveBeenCalledWith(
      expect.objectContaining({
        stripePayoutId: 'po_1',
        stripePayoutPaidAt: new Date('2026-12-07T00:00:00Z'),
      }),
    );
    expect(triggerWorkflow).toHaveBeenCalled();
  });

  it('paid: does nothing without a Connect account', async () => {
    await handlePayoutPaid(payout, null);
    expect(findUser).not.toHaveBeenCalled();
    expect(triggerWorkflow).not.toHaveBeenCalled();
  });

  it('failed: puts the payout sessions back in the payout queue', async () => {
    await handlePayoutFailed(payout, 'acct_expert');

    expect(mockSet).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'COMPLETED', payoutId: null }),
    );
  });
});
