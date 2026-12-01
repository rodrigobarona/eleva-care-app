import { handlePayoutFailed, handlePayoutPaid } from '@/app/api/webhooks/stripe/handlers/payout';
import { db } from '@/drizzle/db';
import { triggerWorkflow } from '@/lib/integrations/email';
import type Stripe from 'stripe';

const mockReturning = jest.fn();
const mockSet = jest.fn((_values: unknown) => ({
  where: () => ({ returning: (...args: unknown[]) => mockReturning(...args) }),
}));
const mockSelectRows = jest.fn();

jest.mock('@/drizzle/db', () => {
  const chain = {
    from: () => chain,
    innerJoin: () => chain,
    where: () => Promise.resolve(mockSelectRows()),
  };
  return {
    db: {
      query: {
        UserTable: { findFirst: jest.fn() },
        ScheduleTable: { findFirst: jest.fn().mockResolvedValue({ timezone: 'Europe/Lisbon' }) },
      },
      update: jest.fn(() => ({ set: (values: unknown) => mockSet(values) })),
      select: () => chain,
    },
  };
});
jest.mock('@/lib/integrations/email', () => ({ triggerWorkflow: jest.fn() }));
jest.mock('@/server/localized-content', () => ({
  getExpertContentOptions: jest.fn().mockResolvedValue({ sourceLocale: 'en' }),
  localizeNamed: jest.fn((row: { name: string }) => ({ name: row.name, description: null })),
}));
const mockRetrievePayout = jest.fn();
jest.mock('@/lib/integrations/stripe', () => ({
  stripe: { payouts: { retrieve: (...args: unknown[]) => mockRetrievePayout(...args) } },
}));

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
    mockSelectRows.mockReturnValue([]);
    mockReturning.mockResolvedValue([]);
    mockRetrievePayout.mockResolvedValue({ status: 'paid' });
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

  it('paid: links the sessions listed by the daily payout job and names them all', async () => {
    mockReturning.mockResolvedValueOnce([{ paymentIntentId: 'pi_a' }, { paymentIntentId: 'pi_b' }]);
    mockSelectRows.mockReturnValue([
      { guestName: 'Ana', eventName: 'Physio', startTime: new Date('2026-12-01T09:00:00Z') },
      { guestName: 'Rita', eventName: 'Physio', startTime: new Date('2026-12-02T09:00:00Z') },
    ]);

    await handlePayoutPaid(
      { ...payout, metadata: { paymentTransferIds: '101,103' } } as unknown as Stripe.Payout,
      'acct_expert',
    );

    // The listed rows get the payout id first (in case the job couldn't save it)
    expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({ payoutId: 'po_1' }));
    expect(triggerWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({ clientName: 'Ana, Rita', serviceName: '2 sessions' }),
      }),
    );
  });

  it('paid: does not re-link sessions when the payout has since failed', async () => {
    mockRetrievePayout.mockResolvedValue({ status: 'failed' });

    await handlePayoutPaid(
      { ...payout, metadata: { paymentTransferIds: '101,103' } } as unknown as Stripe.Payout,
      'acct_expert',
    );

    expect(mockSet).not.toHaveBeenCalledWith(expect.objectContaining({ payoutId: 'po_1' }));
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

  it("paid: writes the email in the expert's language (their choice, else their country)", async () => {
    findUser.mockResolvedValue({
      clerkUserId: 'user_expert',
      email: 'pat@example.com',
      locale: null,
      country: 'BR',
    });
    mockSelectRows.mockReturnValue([
      { guestName: 'Ana', eventName: 'Physio', startTime: new Date('2026-12-01T09:00:00Z') },
      { guestName: 'Rita', eventName: 'Physio', startTime: new Date('2026-12-02T09:00:00Z') },
    ]);

    await handlePayoutPaid(payout, 'acct_expert');

    expect(triggerWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          locale: 'br',
          serviceName: '2 sessões',
          expectedArrivalDate: expect.stringContaining('dezembro'),
        }),
      }),
    );
  });

  it('failed: tells the expert in their chosen language', async () => {
    findUser.mockResolvedValue({ clerkUserId: 'user_expert', locale: 'es', country: 'PT' });

    await handlePayoutFailed(payout, 'acct_expert');

    expect(triggerWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowId: 'marketplace-universal',
        payload: expect.objectContaining({
          locale: 'es',
          message: expect.stringContaining('tu transferencia de 136,00'),
        }),
      }),
    );
  });
});
