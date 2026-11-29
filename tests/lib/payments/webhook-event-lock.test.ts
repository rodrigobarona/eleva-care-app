import {
  claimStripeEvent,
  releaseStripeEvent,
  STRIPE_EVENT_LOCK_TTL_SECONDS,
} from '@/lib/payments/webhook-event-lock';
import { redisManager } from '@/lib/redis/manager';

jest.mock('@/lib/redis/manager', () => ({
  redisManager: { setNx: jest.fn(), del: jest.fn(), get: jest.fn() },
}));

const setNx = redisManager.setNx as unknown as jest.Mock;
const del = redisManager.del as unknown as jest.Mock;
const get = redisManager.get as unknown as jest.Mock;

describe('Stripe event lock', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('claims an event once, with a token and a TTL longer than the webhook run time', async () => {
    setNx.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    const token = await claimStripeEvent('evt_1');
    expect(token).toEqual(expect.any(String));
    await expect(claimStripeEvent('evt_1')).resolves.toBeNull();

    expect(setNx).toHaveBeenCalledWith(
      'stripe:event-lock:evt_1',
      token,
      STRIPE_EVENT_LOCK_TTL_SECONDS,
    );
    expect(STRIPE_EVENT_LOCK_TTL_SECONDS).toBeGreaterThan(120);
  });

  it('lets processing continue if the lock store throws', async () => {
    setNx.mockRejectedValue(new Error('redis down'));
    await expect(claimStripeEvent('evt_2')).resolves.toEqual(expect.any(String));
  });

  it('releases only a lock it still owns', async () => {
    get.mockResolvedValueOnce('my-token').mockResolvedValueOnce('someone-else');

    await releaseStripeEvent('evt_3', 'my-token');
    expect(del).toHaveBeenCalledTimes(1);

    await releaseStripeEvent('evt_3', 'my-token');
    expect(del).toHaveBeenCalledTimes(1);
  });

  it('ignores lock store errors on release', async () => {
    get.mockRejectedValue(new Error('redis down'));
    await expect(releaseStripeEvent('evt_4', 'token')).resolves.toBeUndefined();
  });
});
