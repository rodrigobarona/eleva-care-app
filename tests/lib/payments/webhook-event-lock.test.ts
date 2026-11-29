import { claimStripeEvent, releaseStripeEvent } from '@/lib/payments/webhook-event-lock';
import { redisManager } from '@/lib/redis/manager';

jest.mock('@/lib/redis/manager', () => ({
  redisManager: { setNx: jest.fn(), del: jest.fn() },
}));

const setNx = redisManager.setNx as unknown as jest.Mock;
const del = redisManager.del as unknown as jest.Mock;

describe('Stripe event lock', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('claims an event once (SET NX with a TTL)', async () => {
    setNx.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(claimStripeEvent('evt_1')).resolves.toBe(true);
    await expect(claimStripeEvent('evt_1')).resolves.toBe(false);
    expect(setNx).toHaveBeenCalledWith('stripe:event-lock:evt_1', '1', 300);
  });

  it('lets processing continue if the lock store fails', async () => {
    setNx.mockRejectedValue(new Error('redis down'));
    await expect(claimStripeEvent('evt_2')).resolves.toBe(true);
  });

  it('releases the claim, ignoring lock store errors', async () => {
    del.mockRejectedValue(new Error('redis down'));
    await expect(releaseStripeEvent('evt_3')).resolves.toBeUndefined();
    expect(del).toHaveBeenCalledWith('stripe:event-lock:evt_3');
  });
});
