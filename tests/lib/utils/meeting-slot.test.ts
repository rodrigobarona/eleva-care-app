import { isMeetingHappening } from '@/lib/utils/server/meeting-slot';

describe('isMeetingHappening', () => {
  it('treats a cancelled session as off even when it stays paid (partial or no refund)', () => {
    expect(isMeetingHappening({ cancelledAt: new Date(), stripePaymentStatus: 'succeeded' })).toBe(
      false,
    );
  });

  it('treats failed and refunded payments as off', () => {
    expect(isMeetingHappening({ cancelledAt: null, stripePaymentStatus: 'failed' })).toBe(false);
    expect(isMeetingHappening({ cancelledAt: null, stripePaymentStatus: 'refunded' })).toBe(false);
  });

  it('keeps free, pending and paid sessions', () => {
    expect(isMeetingHappening({ cancelledAt: null, stripePaymentStatus: null })).toBe(true);
    expect(isMeetingHappening({ cancelledAt: null, stripePaymentStatus: 'pending' })).toBe(true);
    expect(isMeetingHappening({ cancelledAt: null, stripePaymentStatus: 'succeeded' })).toBe(true);
  });
});
