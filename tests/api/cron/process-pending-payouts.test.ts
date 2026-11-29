import { db } from '@/drizzle/db';

process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';

const mockStripe = {
  balance: { retrieve: jest.fn() },
  accounts: { retrieve: jest.fn() },
  paymentIntents: { retrieve: jest.fn() as jest.Mock },
  charges: { retrieve: jest.fn() as jest.Mock },
  payouts: { create: jest.fn() },
  transfers: { retrieve: jest.fn() as jest.Mock },
};

jest.mock('stripe', () => jest.fn().mockImplementation(() => mockStripe));

jest.mock('@/drizzle/db', () => ({
  db: {
    query: {
      PaymentTransferTable: { findMany: jest.fn() },
      UserTable: { findMany: jest.fn(), findFirst: jest.fn() },
      EventTable: { findMany: jest.fn(), findFirst: jest.fn() },
      MeetingTable: { findFirst: jest.fn() },
    },
    update: jest.fn(() => ({ set: jest.fn(() => ({ where: jest.fn() })) })),
  },
}));
jest.mock('@/lib/integrations/qstash/cron-auth', () => ({
  isAuthorizedCronRequest: jest.fn().mockResolvedValue(true),
}));
jest.mock('@/lib/integrations/betterstack/heartbeat', () => ({
  sendHeartbeatSuccess: jest.fn(),
  sendHeartbeatFailure: jest.fn(),
}));
jest.mock('@/lib/notifications/payment', () => ({
  createPayoutCompletedNotification: jest.fn(),
}));
jest.mock('@/lib/integrations/novu/email-service');
jest.mock('@/lib/integrations/novu/utils');
jest.mock('next/server', () => ({
  NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ body, init }) },
}));

const findTransfers = db.query.PaymentTransferTable.findMany as unknown as jest.Mock;
const findUsers = db.query.UserTable.findMany as unknown as jest.Mock;
const findEvents = db.query.EventTable.findMany as unknown as jest.Mock;

const HOUR = 60 * 60 * 1000;
const EVENT_ID = '123e4567-e89b-12d3-a456-426614174000';

function unfinishedTransfer(
  hoursFromNow: number,
  paymentIntentId: string,
  amount = 6800,
  transferId: string | null = null,
) {
  return {
    amount,
    currency: 'eur',
    eventId: EVENT_ID,
    paymentIntentId,
    transferId,
    sessionStartTime: new Date(Date.now() + hoursFromNow * HOUR),
  };
}

/** PaymentIntent → destination payment whose balance transaction has `status`. */
function mockPaymentFunds(statusByPaymentIntent: Record<string, 'available' | 'pending' | null>) {
  mockStripe.paymentIntents.retrieve.mockImplementation(async (...args: unknown[]) => {
    const id = args[0] as string;
    const status = statusByPaymentIntent[id];
    if (status === null) return { id, latest_charge: null };
    return {
      id,
      latest_charge: { id: `ch_${id}`, transfer: { destination_payment: `py_${id}` } },
    };
  });
  mockStripe.charges.retrieve.mockImplementation(async (...args: unknown[]) => {
    const id = args[0] as string;
    return {
      id,
      balance_transaction: { status: statusByPaymentIntent[id.replace(/^py_/, '')] },
    };
  });
}

async function runCron() {
  const { GET } = await import('@/app/api/cron/process-pending-payouts/route');
  return GET(new Request('https://eleva.care/api/cron/process-pending-payouts'));
}

describe('process-pending-payouts compliance fallback', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    findUsers.mockResolvedValue([
      {
        clerkUserId: 'user_expert',
        stripeConnectAccountId: 'acct_1',
        firstName: 'Pat',
        lastName: 'M',
        email: 'pat@example.com',
      },
    ]);
    findEvents.mockResolvedValue([{ id: EVENT_ID, durationInMinutes: 60 }]);
    mockStripe.accounts.retrieve.mockResolvedValue({
      settings: { payouts: { schedule: { interval: 'manual' } } },
    });
    mockStripe.payouts.create.mockResolvedValue({ id: 'po_1' });
  });

  it('holds back available money for unfinished sessions, not pending or unpaid money', async () => {
    mockStripe.balance.retrieve.mockResolvedValue({
      available: [{ amount: 20000, currency: 'eur' }],
    });
    findTransfers
      .mockResolvedValueOnce([]) // phase 1: no completed transfers
      .mockResolvedValueOnce([
        unfinishedTransfer(48, 'pi_avail', 6800), // available → held
        unfinishedTransfer(72, 'pi_pending', 5000), // still pending → not held
        unfinishedTransfer(96, 'pi_unpaid', 4000), // unpaid voucher → not held
      ]);
    mockPaymentFunds({ pi_avail: 'available', pi_pending: 'pending', pi_unpaid: null });

    await runCron();

    expect(mockStripe.payouts.create).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 20000 - 6800, currency: 'eur' }),
      { stripeAccount: 'acct_1' },
    );
  });

  it('holds back only what a discounted booking put in the balance before release', async () => {
    mockStripe.balance.retrieve.mockResolvedValue({
      available: [{ amount: 20000, currency: 'eur' }],
    });
    findTransfers
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([unfinishedTransfer(48, 'pi_disc', 6800)]);
    mockPaymentFunds({ pi_disc: 'available' });
    // €80 session with a €10 code: €70 charged, €12 fee → €58 in the balance
    // (Eleva tops it up to €68 only at release).
    mockStripe.paymentIntents.retrieve.mockResolvedValue({
      id: 'pi_disc',
      latest_charge: {
        id: 'ch_disc',
        application_fee_amount: 1200,
        transfer: { amount: 7000, amount_reversed: 0, destination_payment: 'py_pi_disc' },
      },
    });

    await runCron();

    expect(mockStripe.payouts.create).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 20000 - 5800, currency: 'eur' }),
      { stripeAccount: 'acct_1' },
    );
  });

  it('pays nothing when what is left is under EUR 10', async () => {
    mockStripe.balance.retrieve.mockResolvedValue({
      available: [{ amount: 7500, currency: 'eur' }],
    });
    findTransfers
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([unfinishedTransfer(24, 'pi_avail', 6800)]);
    mockPaymentFunds({ pi_avail: 'available' });

    await runCron();

    expect(mockStripe.payouts.create).not.toHaveBeenCalled();
  });

  it('skips the payout (no guessing) when the reserve cannot be computed', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockStripe.balance.retrieve.mockResolvedValue({
      available: [{ amount: 20000, currency: 'eur' }],
    });
    findTransfers.mockResolvedValueOnce([]).mockResolvedValueOnce([unfinishedTransfer(48, 'pi_x')]);
    mockStripe.paymentIntents.retrieve.mockRejectedValue(new Error('Stripe down'));

    await runCron();

    expect(mockStripe.payouts.create).not.toHaveBeenCalled();
  });

  it('holds an early-approved separate transfer already available to the expert', async () => {
    mockStripe.balance.retrieve.mockResolvedValue({
      available: [{ amount: 20000, currency: 'eur' }],
    });
    findTransfers
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([unfinishedTransfer(48, 'pi_sep', 6800, 'tr_sep')]);
    mockStripe.paymentIntents.retrieve.mockResolvedValue({
      id: 'pi_sep',
      latest_charge: { id: 'ch_sep', transfer: null },
    });
    mockStripe.transfers.retrieve.mockResolvedValue({ destination_payment: 'py_sep' });
    mockStripe.charges.retrieve.mockResolvedValue({
      balance_transaction: { status: 'available' },
    });

    await runCron();

    expect(mockStripe.transfers.retrieve).toHaveBeenCalledWith('tr_sep');
    expect(mockStripe.payouts.create).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 20000 - 6800 }),
      { stripeAccount: 'acct_1' },
    );
  });

  it('makes no compliance payout when Stripe has payouts disabled on the account', async () => {
    mockStripe.accounts.retrieve.mockResolvedValue({
      payouts_enabled: false,
      settings: { payouts: { schedule: { interval: 'manual' } } },
    });
    mockStripe.balance.retrieve.mockResolvedValue({
      available: [{ amount: 20000, currency: 'eur' }],
    });
    findTransfers.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

    await runCron();

    expect(mockStripe.payouts.create).not.toHaveBeenCalled();
  });
});
