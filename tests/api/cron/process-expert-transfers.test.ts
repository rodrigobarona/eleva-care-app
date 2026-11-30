import { db } from '@/drizzle/db';
import { checkExistingTransfer } from '@/lib/integrations/stripe/transfer-utils';

process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';

const mockRetrievePaymentIntent = jest.fn();
const mockCreateTransfer = jest.fn();

jest.mock('stripe', () =>
  jest.fn().mockImplementation(() => ({
    paymentIntents: { retrieve: (...args: unknown[]) => mockRetrievePaymentIntent(...args) },
    transfers: { create: (...args: unknown[]) => mockCreateTransfer(...args) },
  })),
);

jest.mock('@/drizzle/db', () => ({
  db: {
    query: {
      PaymentTransferTable: { findMany: jest.fn(), findFirst: jest.fn() },
      UserTable: { findFirst: jest.fn() },
      EventTable: { findFirst: jest.fn() },
    },
    update: jest.fn(() => ({ set: (values: unknown) => mockSetTransfer(values) })),
  },
}));

jest.mock('@/lib/integrations/qstash/cron-auth', () => ({
  isAuthorizedCronRequest: jest.fn().mockResolvedValue(true),
}));
jest.mock('@/lib/integrations/betterstack/heartbeat', () => ({
  sendHeartbeatSuccess: jest.fn(),
  sendHeartbeatFailure: jest.fn(),
}));
const mockSetTransfer = jest.fn((_values: unknown) => ({ where: jest.fn() }));
jest.mock('@/lib/monitoring/admin-alert', () => ({ alertAdmin: jest.fn() }));
jest.mock('@/lib/notifications/payment', () => ({
  createPayoutCompletedNotification: jest.fn(),
  createPayoutFailedNotification: jest.fn(),
}));
jest.mock('@/lib/integrations/stripe/transfer-utils', () => ({
  checkExistingTransfer: jest.fn(),
}));
jest.mock('@/lib/payments/expert-share', () => ({
  topUpBeforeRelease: jest.fn(),
}));
jest.mock('next/server', () => ({
  NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ body, init }) },
}));

const findTransfers = db.query.PaymentTransferTable.findMany as unknown as jest.Mock;
const findTransfer = db.query.PaymentTransferTable.findFirst as unknown as jest.Mock;
const findUser = db.query.UserTable.findFirst as unknown as jest.Mock;
const findEvent = db.query.EventTable.findFirst as unknown as jest.Mock;
const checkExisting = checkExistingTransfer as unknown as jest.Mock;
const ensureShare = jest.requireMock('@/lib/payments/expert-share').topUpBeforeRelease as jest.Mock;

const DAY = 24 * 60 * 60 * 1000;

function readyTransfer(overrides: Record<string, unknown> = {}) {
  return {
    id: 42,
    status: 'READY',
    paymentIntentId: 'pi_ready',
    expertClerkUserId: 'user_expert',
    expertConnectAccountId: 'acct_1',
    eventId: 'evt-1',
    amount: 6800,
    currency: 'eur',
    retryCount: 0,
    created: new Date(Date.now() - 10 * DAY),
    sessionStartTime: new Date(Date.now() - 3 * DAY),
    scheduledTransferTime: new Date(Date.now() - DAY),
    ...overrides,
  };
}

async function runCron() {
  const { GET } = await import('@/app/api/cron/process-expert-transfers/route');
  return GET(new Request('https://eleva.care/api/cron/process-expert-transfers')) as unknown as {
    body: { summary?: { successful: number; failed: number; skipped: number } };
  };
}

describe('process-expert-transfers cron', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    findUser.mockResolvedValue({ country: 'PT' });
    findEvent.mockResolvedValue({ durationInMinutes: 60 });
    // Re-read just before money moves: still waiting for release.
    findTransfer.mockResolvedValue({ status: 'READY', transferId: null });
    ensureShare.mockResolvedValue({ targetAmount: 6800, keptGrossAmount: 8000 });
  });

  it('moves no money when a dispute or refund arrived after the run listed the row', async () => {
    findTransfers.mockResolvedValue([readyTransfer()]);
    findTransfer.mockResolvedValue({ status: 'DISPUTED', transferId: null });
    mockRetrievePaymentIntent.mockResolvedValue({ status: 'succeeded', latest_charge: 'ch_1' });

    const response = await runCron();

    expect(ensureShare).not.toHaveBeenCalled();
    expect(checkExisting).not.toHaveBeenCalled();
    expect(mockCreateTransfer).not.toHaveBeenCalled();
    expect(mockSetTransfer).not.toHaveBeenCalled();
    expect(response.body.summary).toMatchObject({ successful: 0, failed: 0, skipped: 1 });
  });

  it('selects READY transfers as well as PENDING ones', async () => {
    findTransfers.mockResolvedValue([]);

    await runCron();

    // drizzle-orm is mocked globally (tests/setup.ts): eq() returns
    // { field, value }, so collect every compared value in the where tree.
    const values: unknown[] = [];
    const collect = (node: unknown): void => {
      if (!node || typeof node !== 'object') return;
      const { and, or, value } = node as { and?: unknown[]; or?: unknown[]; value?: unknown };
      if ('value' in node) values.push(value);
      [...(and ?? []), ...(or ?? [])].forEach(collect);
    };
    collect(findTransfers.mock.calls[0][0].where);
    expect(values).toEqual(expect.arrayContaining(['PENDING', 'READY', 'APPROVED']));
  });

  it('processes a READY transfer whose payment succeeded', async () => {
    findTransfers.mockResolvedValue([readyTransfer()]);
    mockRetrievePaymentIntent.mockResolvedValue({ status: 'succeeded', latest_charge: 'ch_1' });
    checkExisting.mockResolvedValue({ existingTransferId: 'tr_dest', shouldCreateTransfer: false });

    const response = await runCron();

    expect(checkExisting).toHaveBeenCalledWith(expect.anything(), 'ch_1', {
      id: 42,
      paymentIntentId: 'pi_ready',
    });
    expect(ensureShare).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: 42, expertConnectAccountId: 'acct_1', amount: 6800 }),
      expect.objectContaining({ status: 'succeeded' }),
      'ch_1',
    );
    expect(response.body.summary).toMatchObject({ successful: 1, failed: 0, skipped: 0 });
  });

  it('corrects a row saved before Eleva funded discounts to the full share', async () => {
    findTransfers.mockResolvedValue([readyTransfer({ amount: 5950 })]);
    mockRetrievePaymentIntent.mockResolvedValue({
      status: 'succeeded',
      latest_charge: 'ch_1',
      amount_received: 7000,
    });
    ensureShare.mockResolvedValue({ targetAmount: 6800, keptGrossAmount: 7000 });
    checkExisting.mockResolvedValue({ existingTransferId: 'tr_dest', shouldCreateTransfer: false });

    await runCron();

    expect(mockSetTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 6800, platformFee: 200 }),
    );
    expect(mockSetTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ stripeApplicationFeeAmount: 200 }),
    );
    expect(checkExisting).toHaveBeenCalled();
  });

  it('does not mark the session completed when the discount top-up fails', async () => {
    findTransfers.mockResolvedValue([readyTransfer()]);
    mockRetrievePaymentIntent.mockResolvedValue({ status: 'succeeded', latest_charge: 'ch_1' });
    ensureShare.mockResolvedValue({ holdReason: 'discount top-up failed: insufficient funds' });
    jest.spyOn(console, 'error').mockImplementation(() => {});

    const response = await runCron();

    // Held for the next run: not completed, not failed, no retry used.
    expect(checkExisting).not.toHaveBeenCalled();
    expect(mockSetTransfer).toHaveBeenCalledTimes(1);
    expect(mockSetTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ stripeErrorCode: 'release_held' }),
    );
    expect(mockSetTransfer).not.toHaveBeenCalledWith(
      expect.objectContaining({ status: expect.anything() }),
    );
    expect(response.body.summary).toMatchObject({ successful: 0, failed: 0, skipped: 1 });
  });

  it('fails a transfer at once when the payment was canceled, without notifying the expert', async () => {
    findTransfers.mockResolvedValue([readyTransfer({ status: 'PENDING' })]);
    mockRetrievePaymentIntent.mockResolvedValue({ status: 'canceled', latest_charge: null });
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const { createPayoutFailedNotification } = jest.requireMock('@/lib/notifications/payment');

    const response = await runCron();

    expect(mockSetTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'FAILED', retryCount: 1 }),
    );
    expect(createPayoutFailedNotification).not.toHaveBeenCalled();
    expect(response.body.summary).toMatchObject({ failed: 1, skipped: 0 });
  });

  it('keeps a READY row READY when a retryable error happens', async () => {
    findTransfers.mockResolvedValue([readyTransfer()]);
    mockRetrievePaymentIntent.mockRejectedValue(
      Object.assign(new Error('Rate limited'), { code: 'rate_limit' }),
    );
    jest.spyOn(console, 'error').mockImplementation(() => {});

    await runCron();

    expect(mockSetTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'READY', retryCount: 1 }),
    );
  });

  it('skips an unpaid voucher without using a retry or marking it failed', async () => {
    findTransfers.mockResolvedValue([readyTransfer({ status: 'PENDING' })]);
    mockRetrievePaymentIntent.mockResolvedValue({ status: 'requires_action', latest_charge: null });

    const response = await runCron();

    expect(checkExisting).not.toHaveBeenCalled();
    expect(mockCreateTransfer).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
    expect(mockSetTransfer).not.toHaveBeenCalled();
    expect(response.body.summary).toMatchObject({ successful: 0, failed: 0, skipped: 1 });
  });
});
