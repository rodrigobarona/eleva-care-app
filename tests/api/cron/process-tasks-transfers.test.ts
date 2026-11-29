import { db } from '@/drizzle/db';

process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';

const mockRetrievePaymentIntent = jest.fn();

jest.mock('stripe', () =>
  jest.fn().mockImplementation(() => ({
    paymentIntents: { retrieve: (...args: unknown[]) => mockRetrievePaymentIntent(...args) },
    transfers: { create: jest.fn() },
  })),
);

jest.mock('@/drizzle/db', () => ({
  db: {
    query: { PaymentTransferTable: { findMany: jest.fn() } },
    update: jest.fn(() => ({ set: jest.fn(() => ({ where: jest.fn() })) })),
  },
}));
jest.mock('@/lib/integrations/qstash/cron-auth', () => ({
  isAuthorizedCronRequest: jest.fn().mockResolvedValue(true),
}));
jest.mock('@/lib/payments/expert-share', () => ({
  topUpBeforeRelease: jest.fn().mockResolvedValue({ targetAmount: 6800, keptGrossAmount: 8000 }),
}));
jest.mock('@/lib/integrations/stripe/transfer-utils', () => ({
  checkExistingTransfer: jest.fn(),
}));
jest.mock('next/server', () => ({
  NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ body, init }) },
}));

const findTransfers = db.query.PaymentTransferTable.findMany as unknown as jest.Mock;

async function runCron() {
  const { GET } = await import('@/app/api/cron/process-tasks/route');
  return GET(new Request('https://eleva.care/api/cron/process-tasks')) as unknown as {
    body: unknown;
  };
}

function comparedValues(where: unknown): unknown[] {
  // drizzle-orm is mocked globally (tests/setup.ts): eq() returns { field, value }.
  const values: unknown[] = [];
  const collect = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    const { and, or, value } = node as { and?: unknown[]; or?: unknown[]; value?: unknown };
    if ('value' in node) values.push(value);
    [...(and ?? []), ...(or ?? [])].forEach(collect);
  };
  collect(where);
  return values;
}

describe('process-tasks transfers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  it('leaves READY transfers to process-expert-transfers (payout-delay checks)', async () => {
    findTransfers.mockResolvedValue([]);

    await runCron();

    const values = comparedValues(findTransfers.mock.calls[0][0].where);
    expect(values).toEqual(expect.arrayContaining(['PENDING', 'APPROVED']));
    expect(values).not.toContain('READY');
  });

  it('skips an open voucher without touching the row', async () => {
    findTransfers.mockResolvedValue([
      { id: 7, status: 'PENDING', paymentIntentId: 'pi_open', retryCount: 0 },
    ]);
    mockRetrievePaymentIntent.mockResolvedValue({ status: 'requires_action', latest_charge: null });

    await runCron();

    expect(db.update).not.toHaveBeenCalled();
  });
});
