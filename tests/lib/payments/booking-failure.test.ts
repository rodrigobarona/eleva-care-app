import { decidePaidBookingFailure } from '@/lib/payments/booking-failure';

const now = new Date('2026-12-04T12:00:00Z');
const hoursAgo = (h: number) => new Date(now.getTime() - h * 60 * 60 * 1000);

describe('decidePaidBookingFailure', () => {
  it.each([
    'SLOT_ALREADY_BOOKED',
    'SLOT_TEMPORARILY_RESERVED',
    'INVALID_TIME_SLOT',
    'EVENT_NOT_FOUND',
    'VALIDATION_ERROR',
    undefined,
  ])('refunds permanent failure %s right away', (code) => {
    expect(decidePaidBookingFailure({ code, checkoutCreatedAt: hoursAgo(0.1), now })).toBe(
      'refund',
    );
  });

  it.each(['UNEXPECTED_ERROR', 'CREATION_ERROR', 'AVAILABILITY_UNAVAILABLE'])(
    'retries transient failure %s while the checkout is recent',
    (code) => {
      expect(decidePaidBookingFailure({ code, checkoutCreatedAt: hoursAgo(1), now })).toBe('retry');
    },
  );

  it('refunds a transient failure that keeps failing past the retry window', () => {
    expect(
      decidePaidBookingFailure({ code: 'CREATION_ERROR', checkoutCreatedAt: hoursAgo(7), now }),
    ).toBe('refund');
  });
});
