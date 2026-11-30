import { db } from '@/drizzle/db';
import { createPayoutCompletedNotification } from '@/lib/notifications/payment';
import { redisManager } from '@/lib/redis/manager';

process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';

const mockStripe = {
  balance: { retrieve: jest.fn() },
  accounts: { retrieve: jest.fn() },
  paymentIntents: { retrieve: jest.fn() as jest.Mock },
  charges: { retrieve: jest.fn() as jest.Mock },
  payouts: { create: jest.fn(), list: jest.fn() },
  disputes: { list: jest.fn() },
  transfers: { retrieve: jest.fn() as jest.Mock },
};

jest.mock('stripe', () => jest.fn().mockImplementation(() => mockStripe));

const mockSetRows = jest.fn((_values: unknown) => ({ where: jest.fn() }));
jest.mock('@/drizzle/db', () => {
  const selectChain = {
    from: () => selectChain,
    leftJoin: () => selectChain,
    where: () => Promise.resolve([]),
  };
  return {
    db: {
      query: {
        PaymentTransferTable: { findMany: jest.fn() },
        UserTable: { findMany: jest.fn() },
        EventTable: { findMany: jest.fn() },
      },
      update: jest.fn(() => ({ set: (values: unknown) => mockSetRows(values) })),
      select: () => selectChain,
    },
  };
});
jest.mock('@/lib/integrations/qstash/cron-auth', () => ({
  isAuthorizedCronRequest: jest.fn().mockResolvedValue(true),
}));
jest.mock('@/lib/integrations/betterstack/heartbeat', () => ({
  sendHeartbeatSuccess: jest.fn(),
  sendHeartbeatFailure: jest.fn(),
}));
jest.mock('@/lib/monitoring/admin-alert', () => ({ alertAdmin: jest.fn() }));
jest.mock('@/lib/notifications/payment', () => ({
  createPayoutCompletedNotification: jest.fn(),
}));
jest.mock('next/server', () => ({
  NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ body, init }) },
}));

const findTransfers = db.query.PaymentTransferTable.findMany as unknown as jest.Mock;
const findUsers = db.query.UserTable.findMany as unknown as jest.Mock;
const findEvents = db.query.EventTable.findMany as unknown as jest.Mock;

const HOUR = 60 * 60 * 1000;
const EVENT_ID = '123e4567-e89b-12d3-a456-426614174000';

/** A row whose session started `hoursAgo` (60-minute event). */
function sessionRow(id: number, hoursAgo: number, status = 'COMPLETED', amount = 6800) {
  return {
    id,
    amount,
    currency: 'eur',
    status,
    eventId: EVENT_ID,
    paymentIntentId: `pi_${id}`,
    transferId: null,
    sessionStartTime: new Date(Date.now() - hoursAgo * HOUR),
  };
}

/** Each PaymentIntent's destination payment, with its balance transaction status. */
function mockFunds(statusById: Record<string, 'available' | 'pending'>) {
  mockStripe.paymentIntents.retrieve.mockImplementation(async (...args: unknown[]) => ({
    id: args[0] as string,
    latest_charge: {
      id: `ch_${args[0] as string}`,
      application_fee_amount: 1200,
      transfer: {
        amount: 8000,
        amount_reversed: 0,
        destination_payment: `py_${args[0] as string}`,
      },
    },
  }));
  mockStripe.charges.retrieve.mockImplementation(async (...args: unknown[]) => ({
    id: args[0] as string,
    balance_transaction: { status: statusById[(args[0] as string).replace(/^py_/, '')] },
  }));
}

async function runCron() {
  const { GET } = await import('@/app/api/cron/process-pending-payouts/route');
  return GET(new Request('https://eleva.care/api/cron/process-pending-payouts')) as unknown as {
    body: { summary: { payouts: number; details: Array<{ status: string; reason?: string }> } };
  };
}

describe('process-pending-payouts: one payout per expert per day', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(redisManager, 'setNxStrict').mockResolvedValue(true);
    jest.spyOn(redisManager, 'del').mockResolvedValue(undefined);
    findUsers.mockResolvedValue([
      {
        clerkUserId: 'user_expert',
        stripeConnectAccountId: 'acct_expert',
        firstName: 'Pat',
        lastName: 'Mota',
        email: 'pat@example.com',
      },
    ]);
    findEvents.mockResolvedValue([{ id: EVENT_ID, durationInMinutes: 60 }]);
    mockStripe.accounts.retrieve.mockResolvedValue({
      payouts_enabled: true,
      settings: { payouts: { schedule: { interval: 'manual' } } },
    });
    mockStripe.payouts.create.mockResolvedValue({ id: 'po_daily' });
    mockStripe.payouts.list.mockResolvedValue({ data: [] });
    mockStripe.disputes.list.mockResolvedValue({ data: [] });
  });

  it('pays all ready sessions in a single payout and marks them paid', async () => {
    findTransfers.mockResolvedValue([sessionRow(1, 72), sessionRow(2, 48)]);
    mockFunds({ pi_1: 'available', pi_2: 'available' });
    mockStripe.balance.retrieve.mockResolvedValue({
      available: [{ currency: 'eur', amount: 13600 }],
    });

    const response = await runCron();

    expect(mockStripe.payouts.create).toHaveBeenCalledTimes(1);
    expect(mockStripe.payouts.create).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 13600,
        currency: 'eur',
        description: 'Eleva Care: 2 sessions',
        metadata: expect.objectContaining({ paymentTransferIds: '1,2', extraAmount: '0' }),
      }),
      expect.objectContaining({
        stripeAccount: 'acct_expert',
        idempotencyKey: expect.stringMatching(/^daily-payout:acct_expert:\d{4}-\d{2}-\d{2}:/),
      }),
    );
    expect(mockSetRows).toHaveBeenCalledWith(
      expect.objectContaining({ payoutId: 'po_daily', status: 'PAID_OUT' }),
    );
    expect(createPayoutCompletedNotification).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 13600, payoutId: 'po_daily' }),
    );
    // In-app only: the payout.paid webhook sends the email.
    expect(createPayoutCompletedNotification).toHaveBeenCalledWith(
      expect.not.objectContaining({ expertEmail: expect.anything() }),
    );
    expect(response.body.summary.payouts).toBe(1);
  });

  it('holds the money of a session still in its complaint window', async () => {
    findTransfers.mockResolvedValue([sessionRow(1, 72), sessionRow(2, 2)]);
    mockFunds({ pi_1: 'available', pi_2: 'available' });
    mockStripe.balance.retrieve.mockResolvedValue({
      available: [{ currency: 'eur', amount: 13600 }],
    });

    await runCron();

    expect(mockStripe.payouts.create).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 6800,
        metadata: expect.objectContaining({ paymentTransferIds: '1' }),
      }),
      expect.anything(),
    );
  });

  it('never pays part of a session when its money is not all there', async () => {
    findTransfers.mockResolvedValue([sessionRow(1, 72)]);
    mockFunds({ pi_1: 'available' });
    mockStripe.balance.retrieve.mockResolvedValue({
      available: [{ currency: 'eur', amount: 5000 }],
    });

    const response = await runCron();

    expect(mockStripe.payouts.create).not.toHaveBeenCalled();
    expect(response.body.summary.details[0]).toMatchObject({ status: 'skipped' });
  });

  it('pays other available money (e.g. a fee refund) on its own, labelled as balance', async () => {
    findTransfers.mockResolvedValue([]);
    mockStripe.balance.retrieve.mockResolvedValue({
      available: [{ currency: 'eur', amount: 5850 }],
    });

    await runCron();

    expect(mockStripe.payouts.create).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 5850, description: 'Eleva Care: balance' }),
      expect.anything(),
    );
    expect(mockSetRows).not.toHaveBeenCalled();
  });

  it('makes no payout when a lookup fails (never guesses what to hold)', async () => {
    findTransfers.mockResolvedValue([sessionRow(1, 72)]);
    mockStripe.paymentIntents.retrieve.mockRejectedValue(new Error('Stripe down'));
    mockStripe.balance.retrieve.mockResolvedValue({
      available: [{ currency: 'eur', amount: 6800 }],
    });

    const response = await runCron();

    expect(mockStripe.payouts.create).not.toHaveBeenCalled();
    expect(response.body.summary.details[0]).toMatchObject({ status: 'failed' });
  });

  it('skips accounts with payouts disabled, automatic payouts, or another run in progress', async () => {
    mockStripe.accounts.retrieve.mockResolvedValueOnce({ payouts_enabled: false });
    let response = await runCron();
    expect(response.body.summary.details[0]).toMatchObject({ reason: 'payouts disabled' });

    mockStripe.accounts.retrieve.mockResolvedValueOnce({
      payouts_enabled: true,
      settings: { payouts: { schedule: { interval: 'daily' } } },
    });
    response = await runCron();
    expect(response.body.summary.details[0]).toMatchObject({ reason: 'automatic payouts' });

    (redisManager.setNxStrict as jest.Mock).mockResolvedValueOnce(false);
    response = await runCron();
    expect(response.body.summary.details[0]).toMatchObject({ reason: 'already running' });

    expect(mockStripe.payouts.create).not.toHaveBeenCalled();
  });

  it('makes at most one daily payout per expert per day (e.g. after a retried run)', async () => {
    mockStripe.payouts.list.mockResolvedValue({
      data: [{ id: 'po_earlier', status: 'pending', metadata: { source: 'daily_payout' } }],
    });

    const response = await runCron();

    expect(mockStripe.payouts.create).not.toHaveBeenCalled();
    expect(response.body.summary.details[0]).toMatchObject({ reason: 'already paid today' });
  });

  it('pays a disputed session once Eleva has won every dispute, and holds it otherwise', async () => {
    findTransfers.mockResolvedValue([sessionRow(1, 72, 'DISPUTED')]);
    mockFunds({ pi_1: 'available' });
    mockStripe.balance.retrieve.mockResolvedValue({
      available: [{ currency: 'eur', amount: 6800 }],
    });

    mockStripe.disputes.list.mockResolvedValue({ data: [{ status: 'under_review' }] });
    await runCron();
    expect(mockStripe.payouts.create).not.toHaveBeenCalled();

    mockStripe.disputes.list.mockResolvedValue({ data: [{ status: 'won' }] });
    await runCron();
    expect(mockStripe.payouts.create).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 6800 }),
      expect.anything(),
    );
  });

  it("holds a refund's money when the expert's transfer wasn't reversed, and alerts", async () => {
    const { alertAdmin } = jest.requireMock('@/lib/monitoring/admin-alert');
    findTransfers.mockResolvedValue([sessionRow(1, 72, 'REFUNDED')]);
    mockFunds({ pi_1: 'available' }); // transfer not reversed: €68 still in the balance
    mockStripe.balance.retrieve.mockResolvedValue({
      available: [{ currency: 'eur', amount: 6800 }],
    });

    await runCron();
    expect(mockStripe.payouts.create).not.toHaveBeenCalled();
    expect(alertAdmin).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'payout-held-money:acct_expert' }),
    );

    // Reversed by the refund: nothing held, the balance is paid as usual.
    (alertAdmin as jest.Mock).mockClear();
    const retrieve = mockStripe.paymentIntents.retrieve.getMockImplementation()!;
    mockStripe.paymentIntents.retrieve.mockImplementation(async (...args: unknown[]) => {
      const intent = await retrieve(...args);
      intent.latest_charge.transfer.amount_reversed = 8000;
      return intent;
    });
    await runCron();
    expect(alertAdmin).not.toHaveBeenCalled();
    expect(mockStripe.payouts.create).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 6800, description: 'Eleva Care: balance' }),
      expect.anything(),
    );
  });
});
