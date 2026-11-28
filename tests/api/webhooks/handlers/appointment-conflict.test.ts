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
jest.mock('@/lib/integrations/novu/email-service');
jest.mock('@/lib/integrations/novu/utils');

const findEvent = db.query.EventTable.findFirst as unknown as jest.Mock;
const findBlocked = db.query.BlockedDatesTable.findMany as unknown as jest.Mock;
const findSettings = db.query.schedulingSettings.findFirst as unknown as jest.Mock;

const inOneHour = () => new Date(Date.now() + 60 * 60 * 1000);
const blockedToday = (start: Date) => [
  { id: 1, date: start.toISOString().slice(0, 10), timezone: 'UTC', reason: 'Holiday' },
];

describe('checkAppointmentConflict (late Multibanco payment)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    findEvent.mockResolvedValue({ durationInMinutes: 60 });
    mockLimit.mockResolvedValue([]);
    findSettings.mockResolvedValue({ minimumNotice: 1440 });
  });

  it('applies blocked dates and minimum notice to normal bookings', async () => {
    const start = inOneHour();
    findBlocked.mockResolvedValue([]);
    await expect(
      checkAppointmentConflict('user_expert', start, 'evt', 'pi_1'),
    ).resolves.toMatchObject({ hasConflict: true, reason: 'minimum_notice_violation' });

    findBlocked.mockResolvedValue(blockedToday(start));
    await expect(
      checkAppointmentConflict('user_expert', start, 'evt', 'pi_1'),
    ).resolves.toMatchObject({ hasConflict: true, reason: 'expert_blocked_date' });
  });

  it('skips blocked dates and minimum notice for a private booking link', async () => {
    const start = inOneHour();
    findBlocked.mockResolvedValue(blockedToday(start));

    await expect(
      checkAppointmentConflict('user_expert', start, 'evt', 'pi_1', { skipScheduleRules: true }),
    ).resolves.toEqual({ hasConflict: false });
    expect(findBlocked).not.toHaveBeenCalled();
    expect(findSettings).not.toHaveBeenCalled();
  });

  it('still reports overlaps for a private booking link', async () => {
    mockLimit.mockResolvedValue([{ id: 'other', startTime: inOneHour(), durationInMinutes: 60 }]);

    await expect(
      checkAppointmentConflict('user_expert', inOneHour(), 'evt', 'pi_1', {
        skipScheduleRules: true,
      }),
    ).resolves.toMatchObject({ hasConflict: true, reason: 'time_range_overlap' });
  });

  it('treats an explicit minimum notice of 0 as no notice', async () => {
    findBlocked.mockResolvedValue([]);
    findSettings.mockResolvedValue({ minimumNotice: 0 });

    await expect(
      checkAppointmentConflict('user_expert', inOneHour(), 'evt', 'pi_1'),
    ).resolves.toEqual({ hasConflict: false });
  });
});
