import { alertAdmin } from '@/lib/monitoring/admin-alert';
import { alertIfPackCancelledAfterBooking } from '@/lib/payments/pack-late-booking';

jest.mock('@/drizzle/db', () => ({
  db: { query: { PackPurchaseTable: { findFirst: jest.fn() } } },
}));
jest.mock('@/lib/monitoring/admin-alert', () => ({ alertAdmin: jest.fn() }));

const findFirst = jest.requireMock('@/drizzle/db').db.query.PackPurchaseTable
  .findFirst as jest.Mock;

const input = { packPurchaseId: 'pack-1', meetingId: 'm-1', checkoutSessionId: 'cs_1' };

describe('alertIfPackCancelledAfterBooking', () => {
  beforeEach(() => jest.clearAllMocks());

  it('alerts an admin when the pack is cancelled by the time the session is linked', async () => {
    // The webhook read the pack as active before linking; it is read again.
    findFirst.mockResolvedValue({ status: 'cancelled' });
    await expect(alertIfPackCancelledAfterBooking(input)).resolves.toBe(true);
    expect(alertAdmin).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'pack-booking-after-cancellation:m-1',
        details: input,
      }),
    );
  });

  it('stays quiet while the pack is still active', async () => {
    findFirst.mockResolvedValue({ status: 'active' });
    await expect(alertIfPackCancelledAfterBooking(input)).resolves.toBe(false);
    expect(alertAdmin).not.toHaveBeenCalled();
  });

  it('never fails the webhook when the pack cannot be read', async () => {
    findFirst.mockRejectedValue(new Error('db down'));
    await expect(alertIfPackCancelledAfterBooking(input)).resolves.toBe(false);
  });
});
