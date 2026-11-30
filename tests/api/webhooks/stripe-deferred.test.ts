import { handleChargeRefunded } from '@/app/api/webhooks/stripe/handlers/payment';
import { db } from '@/drizzle/db';
import { NextRequest } from 'next/server';

const mockConstructEvent = jest.fn();
jest.mock('@/lib/integrations/stripe', () => ({
  stripe: { webhooks: { constructEvent: (...args: unknown[]) => mockConstructEvent(...args) } },
}));

const mockPublishJSON = jest.fn();
const mockVerify = jest.fn();
jest.mock('@upstash/qstash', () => ({
  Client: jest.fn().mockImplementation(() => ({
    publishJSON: (...args: unknown[]) => mockPublishJSON(...args),
  })),
  Receiver: jest.fn().mockImplementation(() => ({
    verify: (...args: unknown[]) => mockVerify(...args),
  })),
}));

jest.mock('@/drizzle/db', () => ({
  db: {
    query: { StripeProcessedEventTable: { findFirst: jest.fn() } },
    insert: jest.fn(() => ({
      values: () => ({ onConflictDoNothing: () => Promise.resolve({}) }),
    })),
  },
}));
jest.mock('@/lib/payments/webhook-event-lock', () => ({
  claimStripeEvent: jest.fn().mockResolvedValue('claim'),
  releaseStripeEvent: jest.fn(),
}));
jest.mock('@/lib/redis/webhook-monitor', () => ({
  webhookMonitor: {
    recordSuccess: jest.fn().mockResolvedValue(undefined),
    recordFailure: jest.fn().mockResolvedValue(undefined),
  },
}));
jest.mock('@/app/api/webhooks/stripe/handlers/payment', () => ({
  handleChargeRefunded: jest.fn(),
}));
jest.mock('@/app/utils/novu');
jest.mock('@/lib/integrations/novu/utils');
jest.mock('@/lib/integrations/novu/email-service');

const findProcessed = db.query.StripeProcessedEventTable.findFirst as unknown as jest.Mock;
const refundEvent = {
  id: 'evt_refund_1',
  type: 'charge.refunded',
  data: { object: { id: 'ch_1', amount: 7000, amount_refunded: 7000, refunded: true } },
};

const URL_ = 'https://eleva.care/api/webhooks/stripe';

/** A QStash-style JWT whose subject is `sub` (the signature itself is mocked). */
function qstashJwt(sub: string) {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'HS256' })}.${part({ sub })}.sig`;
}

function stripeDelivery() {
  return new NextRequest(URL_, {
    method: 'POST',
    headers: { 'stripe-signature': 't=1,v1=sig' },
    body: '{}',
  });
}

function qstashCallback(body: string, { sub = URL_, url = URL_, deferred = true } = {}) {
  return new NextRequest(url, {
    method: 'POST',
    headers: {
      'upstash-signature': qstashJwt(sub),
      ...(deferred ? { 'x-eleva-stripe-deferred': '1' } : {}),
    },
    body,
  });
}

async function post(request: NextRequest) {
  const { POST } = await import('@/app/api/webhooks/stripe/route');
  return POST(request);
}

const ENV_KEYS = [
  'STRIPE_WEBHOOK_SECRET',
  'QSTASH_TOKEN',
  'QSTASH_CURRENT_SIGNING_KEY',
  'QSTASH_NEXT_SIGNING_KEY',
  'NEXT_PUBLIC_APP_URL',
  'VERCEL_ENV',
  'STRIPE_WEBHOOK_INLINE',
] as const;
const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

describe('Stripe webhook: fast reply, processed via QStash', () => {
  beforeAll(() => {
    for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  });

  afterAll(() => {
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
    process.env.QSTASH_TOKEN = 'qstash_test';
    process.env.QSTASH_CURRENT_SIGNING_KEY = 'sig_current';
    process.env.QSTASH_NEXT_SIGNING_KEY = 'sig_next';
    process.env.NEXT_PUBLIC_APP_URL = 'https://eleva.care';
    process.env.VERCEL_ENV = 'production';
    delete process.env.STRIPE_WEBHOOK_INLINE;
    mockConstructEvent.mockReturnValue(refundEvent);
    mockPublishJSON.mockResolvedValue({ messageId: 'msg_1' });
    mockVerify.mockResolvedValue(true);
    findProcessed.mockResolvedValue(undefined);
  });

  it('answers Stripe at once and queues the signed event (deduplicated per event)', async () => {
    const response = await post(stripeDelivery());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ received: true, queued: true });
    expect(mockPublishJSON).toHaveBeenCalledWith(
      expect.objectContaining({
        url: URL_,
        body: refundEvent,
        deduplicationId: 'stripe-evt_refund_1',
        retries: 3,
        failureCallback: `${URL_}?deferred=failed`,
      }),
    );
    expect(handleChargeRefunded).not.toHaveBeenCalled();
  });

  it.each([
    ['QStash refuses the event', () => mockPublishJSON.mockRejectedValue(new Error('down'))],
    [
      'the event was already queued (e.g. a manual resend)',
      () => mockPublishJSON.mockResolvedValue({ messageId: 'msg_1', deduplicated: true }),
    ],
    ['STRIPE_WEBHOOK_INLINE=true', () => (process.env.STRIPE_WEBHOOK_INLINE = 'true')],
    ['the signing keys are missing', () => delete process.env.QSTASH_NEXT_SIGNING_KEY],
    ['not in production', () => (process.env.VERCEL_ENV = 'preview')],
  ])('processes inline (never drops the event) when %s', async (_case, setUp) => {
    setUp();

    const response = await post(stripeDelivery());

    expect(response.status).toBe(200);
    expect(handleChargeRefunded).toHaveBeenCalledTimes(1);
  });

  it('does not queue an event already processed', async () => {
    findProcessed.mockResolvedValue({ eventId: 'evt_refund_1' });

    const response = await post(stripeDelivery());

    expect(await response.json()).toMatchObject({ deduplicated: true });
    expect(mockPublishJSON).not.toHaveBeenCalled();
  });

  it('QStash callback: runs the handlers on the queued event', async () => {
    const response = await post(qstashCallback(JSON.stringify(refundEvent)));

    expect(response.status).toBe(200);
    expect(handleChargeRefunded).toHaveBeenCalledWith(refundEvent.data.object);
  });

  it('QStash callback: accepts another host for the same path (alias / domain change)', async () => {
    const response = await post(
      qstashCallback(JSON.stringify(refundEvent), {
        sub: 'https://www.eleva.care/api/webhooks/stripe',
      }),
    );
    expect(response.status).toBe(200);
  });

  it('QStash callback: fails (so QStash retries) when a handler throws', async () => {
    (handleChargeRefunded as jest.Mock).mockRejectedValueOnce(new Error('neon timeout'));

    const response = await post(qstashCallback(JSON.stringify(refundEvent)));

    expect(response.status).toBe(500);
  });

  it('QStash callback: rejects a bad signature or one issued for another endpoint', async () => {
    mockVerify.mockResolvedValueOnce(false);
    expect((await post(qstashCallback(JSON.stringify(refundEvent)))).status).toBe(401);

    const otherEndpoint = qstashCallback(JSON.stringify(refundEvent), {
      sub: 'https://eleva.care/api/cron/process-pending-payouts',
    });
    expect((await post(otherEndpoint)).status).toBe(401);
    expect(handleChargeRefunded).not.toHaveBeenCalled();
  });

  it('QStash callback: an invalid event is acknowledged (no wasted retries) and not processed', async () => {
    const response = await post(qstashCallback(JSON.stringify({ id: 'nope' })));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ received: false });
    expect(handleChargeRefunded).not.toHaveBeenCalled();
  });

  it('QStash failure callback: raises a MANUAL RECOVERY alert with the event id', async () => {
    const failure = {
      status: 500,
      sourceBody: Buffer.from(JSON.stringify(refundEvent)).toString('base64'),
    };

    const response = await post(
      qstashCallback(JSON.stringify(failure), { url: `${URL_}?deferred=failed`, deferred: false }),
    );

    expect(response.status).toBe(200);
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('MANUAL RECOVERY: Stripe event evt_refund_1 (charge.refunded)'),
    );
    expect(handleChargeRefunded).not.toHaveBeenCalled();
  });
});
