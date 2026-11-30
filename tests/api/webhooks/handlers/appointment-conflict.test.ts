import { checkAppointmentConflict } from '@/app/api/webhooks/stripe/handlers/payment';
import { db } from '@/drizzle/db';

const mockLimit = jest.fn();
jest.mock('@/drizzle/db', () => {
  const chain = {
    from: () => chain,
    innerJoin: () => chain,
    where: () => chain,
    limit: (...args: unknown[]) => mockLimit(...args),
  };
  return {
    db: {
      query: {
        EventTable: { findFirst: jest.fn() },
        BlockedDatesTable: { findMany: jest.fn() },
        schedulingSettings: { findFirst: jest.fn() },
      },
      select: () => chain,
    },
  };
});
jest.mock('@/lib/integrations/stripe', () => ({ stripe: {}, withRetry: jest.fn() }));
jest.mock('@/lib/integrations/email/email-service');
jest.mock('@/lib/integrations/email/trigger');

const findEvent = db.query.EventTable.findFirst as unknown as jest.Mock;
const findBlocked = db.query.BlockedDatesTable.findMany as unknown as jest.Mock;
const findSettings = db.query.schedulingSettings.findFirst as unknown as jest.Mock;

const HOUR = 60 * 60 * 1000;
const inHours = (h: number) => new Date(Date.now() + h * HOUR);
const blockedOn = (start: Date, createdAt: Date) => [
  { id: 1, date: start.toISOString().slice(0, 10), timezone: 'UTC', reason: 'Ill', createdAt },
];

describe('checkAppointmentConflict (late Multibanco payment)', () => {
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    findEvent.mockResolvedValue({ durationInMinutes: 60 });
    findBlocked.mockResolvedValue([]);
    mockLimit.mockResolvedValue([]);
    findSettings.mockResolvedValue({ minimumNotice: 1440 });
  });

  afterEach(() => {
    // The function must reach its real result, not an error path.
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('applies minimum notice and blocked dates to normal bookings', async () => {
    const start = inHours(2);
    await expect(
      checkAppointmentConflict('user_expert', start, 'evt', 'pi_1'),
    ).resolves.toMatchObject({ hasConflict: true, reason: 'minimum_notice_violation' });

    findBlocked.mockResolvedValue(blockedOn(start, new Date(Date.now() - 48 * HOUR)));
    await expect(
      checkAppointmentConflict('user_expert', start, 'evt', 'pi_1'),
    ).resolves.toMatchObject({ hasConflict: true, reason: 'expert_blocked_date' });
  });

  it('private link: no minimum notice, and dates blocked before checkout are ignored', async () => {
    const start = inHours(2);
    const checkoutAt = new Date(Date.now() - 24 * HOUR);
    findBlocked.mockResolvedValue(blockedOn(start, new Date(Date.now() - 48 * HOUR)));

    await expect(
      checkAppointmentConflict('user_expert', start, 'evt', 'pi_1', {
        privateLinkCheckoutAt: checkoutAt,
      }),
    ).resolves.toEqual({ hasConflict: false });
    expect(mockLimit).toHaveBeenCalled();
    expect(findSettings).not.toHaveBeenCalled();
  });

  it('private link: a date blocked after checkout still triggers a refund', async () => {
    const start = inHours(48);
    const checkoutAt = new Date(Date.now() - 24 * HOUR);
    findBlocked.mockResolvedValue(blockedOn(start, new Date(Date.now() - HOUR)));

    await expect(
      checkAppointmentConflict('user_expert', start, 'evt', 'pi_1', {
        privateLinkCheckoutAt: checkoutAt,
      }),
    ).resolves.toMatchObject({ hasConflict: true, reason: 'expert_blocked_date' });
  });

  it('private link: a session that already started is refunded', async () => {
    await expect(
      checkAppointmentConflict('user_expert', inHours(-1), 'evt', 'pi_1', {
        privateLinkCheckoutAt: new Date(Date.now() - 72 * HOUR),
      }),
    ).resolves.toMatchObject({ hasConflict: true });
  });

  it('private link: overlaps still count', async () => {
    mockLimit.mockResolvedValue([{ id: 'other', startTime: inHours(2), durationInMinutes: 60 }]);
    await expect(
      checkAppointmentConflict('user_expert', inHours(2), 'evt', 'pi_1', {
        privateLinkCheckoutAt: new Date(),
      }),
    ).resolves.toMatchObject({ hasConflict: true, reason: 'time_range_overlap' });
  });

  it('treats an explicit minimum notice of 0 as no notice', async () => {
    findSettings.mockResolvedValue({ minimumNotice: 0 });
    await expect(
      checkAppointmentConflict('user_expert', inHours(1), 'evt', 'pi_1'),
    ).resolves.toEqual({
      hasConflict: false,
    });
    expect(mockLimit).toHaveBeenCalled();
  });

  it('rethrows database errors instead of reporting "no conflict"', async () => {
    mockLimit.mockRejectedValue(new Error('neon timeout'));
    await expect(
      checkAppointmentConflict('user_expert', inHours(48), 'evt', 'pi_1'),
    ).rejects.toThrow('neon timeout');
    errorSpy.mockClear(); // the function logs the failure before rethrowing
  });
});
