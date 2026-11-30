import { handleChargeRefunded } from '@/app/api/webhooks/stripe/handlers/payment';
import { db } from '@/drizzle/db';

const mockConstructEvent = jest.fn();
const mockRetrieveEvent = jest.fn();
jest.mock('@/lib/integrations/stripe', () => ({
  stripe: {
    webhooks: { constructEvent: (...args: unknown[]) => mockConstructEvent(...args) },
    events: { retrieve: (...args: unknown[]) => mockRetrieveEvent(...args) },
  },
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
  account: undefined,
  data: { object: { id: 'ch_1', amount: 7000, amount_refunded: 7000, refunded: true } },
};

function stripeDelivery() {
  return new Request('https://eleva.care/api/webhooks/stripe', {
    method: 'POST',
    headers: { 'stripe-signature': 't=1,v1=sig' },
    body: '{}',
  });
}

function qstashCallback(body: unknown, signature = 'qstash-jwt') {
  return new Request('https://eleva.care/api/webhooks/stripe', {
    method: 'POST',
    headers: { 'x-eleva-stripe-deferred': '1', 'upstash-signature': signature },
    body: JSON.stringify(body),
  });
}

async function post(request: Request) {
  const { POST } = await import('@/app/api/webhooks/stripe/route');
  return POST(request as never);
}

describe('Stripe webhook: fast reply, processed via QStash', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
    process.env.QSTASH_TOKEN = 'qstash_test';
    process.env.QSTASH_CURRENT_SIGNING_KEY = 'sig_current';
    process.env.QSTASH_NEXT_SIGNING_KEY = 'sig_next';
    process.env.NEXT_PUBLIC_APP_URL = 'https://eleva.care';
    delete process.env.STRIPE_WEBHOOK_INLINE;
    mockConstructEvent.mockReturnValue(refundEvent);
    mockRetrieveEvent.mockResolvedValue(refundEvent);
    mockPublishJSON.mockResolvedValue({ messageId: 'msg_1' });
    mockVerify.mockResolvedValue(true);
    findProcessed.mockResolvedValue(undefined);
  });

  afterAll(() => {
    delete process.env.QSTASH_TOKEN;
  });

  it('answers Stripe at once and queues the event id (deduplicated per event)', async () => {
    const response = await post(stripeDelivery());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ received: true, queued: true });
    expect(mockPublishJSON).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://eleva.care/api/webhooks/stripe',
        body: { eventId: 'evt_refund_1', account: null },
        deduplicationId: 'stripe-evt_refund_1',
        retries: 5,
      }),
    );
    expect(handleChargeRefunded).not.toHaveBeenCalled();
  });

  it('processes inline (never drops the event) when QStash refuses it', async () => {
    mockPublishJSON.mockRejectedValue(new Error('QStash down'));

    const response = await post(stripeDelivery());

    expect(response.status).toBe(200);
    expect(handleChargeRefunded).toHaveBeenCalledTimes(1);
  });

  it('processes inline when turned off with STRIPE_WEBHOOK_INLINE=true', async () => {
    process.env.STRIPE_WEBHOOK_INLINE = 'true';

    await post(stripeDelivery());

    expect(mockPublishJSON).not.toHaveBeenCalled();
    expect(handleChargeRefunded).toHaveBeenCalledTimes(1);
  });

  it('does not queue an event already processed', async () => {
    findProcessed.mockResolvedValue({ eventId: 'evt_refund_1' });

    const response = await post(stripeDelivery());

    expect(await response.json()).toMatchObject({ deduplicated: true });
    expect(mockPublishJSON).not.toHaveBeenCalled();
  });

  it('QStash callback: re-reads the event from Stripe and runs the handlers', async () => {
    const response = await post(qstashCallback({ eventId: 'evt_refund_1', account: null }));

    expect(mockVerify).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'https://eleva.care/api/webhooks/stripe' }),
    );
    expect(mockRetrieveEvent).toHaveBeenCalledWith('evt_refund_1', {}, undefined);
    expect(handleChargeRefunded).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(200);
  });

  it('QStash callback: fails (so QStash retries) when a handler throws', async () => {
    (handleChargeRefunded as jest.Mock).mockRejectedValueOnce(new Error('neon timeout'));

    const response = await post(qstashCallback({ eventId: 'evt_refund_1' }));

    expect(response.status).toBe(500);
  });

  it('QStash callback: rejects a bad signature or payload', async () => {
    mockVerify.mockResolvedValueOnce(false);
    expect((await post(qstashCallback({ eventId: 'evt_refund_1' }))).status).toBe(401);
    expect(mockRetrieveEvent).not.toHaveBeenCalled();

    expect((await post(qstashCallback({ eventId: 'not-an-event' }))).status).toBe(400);
  });
});
