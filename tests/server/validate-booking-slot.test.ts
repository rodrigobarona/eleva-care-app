import { db } from '@/drizzle/db';
import { hasTimedCalendarConflict } from '@/lib/utils/server/calendar-conflicts';
import { getValidTimesFromSchedule } from '@/lib/utils/server/scheduling';
import { validateBookingSlot } from '@/server/meetings';

jest.mock('@/drizzle/db', () => ({
  db: {
    query: {
      BlockedDatesTable: { findMany: jest.fn() },
      schedulingSettings: { findFirst: jest.fn() },
    },
  },
}));
jest.mock('@/lib/utils/server/scheduling', () => ({ getValidTimesFromSchedule: jest.fn() }));
jest.mock('@/lib/utils/server/calendar-conflicts', () => ({ hasTimedCalendarConflict: jest.fn() }));
jest.mock('@/lib/utils/server/audit', () => ({ logAuditEvent: jest.fn() }));
jest.mock('@/lib/integrations/email', () => ({ triggerWorkflow: jest.fn() }));
const mockGetCalendarEventTimes = jest.fn();
jest.mock('@/server/googleCalendar', () => ({
  __esModule: true,
  default: {
    getInstance: () => ({
      getCalendarEventTimes: (...args: unknown[]) => mockGetCalendarEventTimes(...args),
    }),
  },
  createCalendarEvent: jest.fn(),
}));

const findBlocked = db.query.BlockedDatesTable.findMany as unknown as jest.Mock;
const findSettings = db.query.schedulingSettings.findFirst as unknown as jest.Mock;
const validTimes = getValidTimesFromSchedule as unknown as jest.Mock;
const calendarConflict = hasTimedCalendarConflict as unknown as jest.Mock;

const DAY = 24 * 60 * 60 * 1000;
const event = { id: 'evt', clerkUserId: 'user_expert', durationInMinutes: 60, isActive: true };
const inDays = (days: number) => new Date(Date.now() + days * DAY);

describe('validateBookingSlot', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    findBlocked.mockResolvedValue([]);
    findSettings.mockResolvedValue({
      minimumNotice: 1440,
      bookingWindowDays: 14,
      beforeEventBuffer: 10,
      afterEventBuffer: 0,
    });
    validTimes.mockImplementation(async (...args: unknown[]) => args[0] as Date[]);
    calendarConflict.mockResolvedValue(false);
    mockGetCalendarEventTimes.mockResolvedValue([]);
  });

  const check = (overrides: Partial<Parameters<typeof validateBookingSlot>[0]> = {}) =>
    validateBookingSlot({
      event,
      startTime: inDays(3),
      guestEmail: 'guest@example.com',
      hasValidInvite: false,
      ...overrides,
    });

  it('accepts a slot that the schedule offers', async () => {
    await expect(check()).resolves.toEqual({ valid: true });
    expect(validTimes).toHaveBeenCalledWith([expect.any(Date)], event, [], 'guest@example.com', {
      settings: { minimumNotice: 1440, beforeEventBuffer: 10, afterEventBuffer: 0 },
    });
  });

  it('rejects a slot outside the schedule (e.g. 3 a.m., past time, overlap)', async () => {
    validTimes.mockResolvedValue([]);
    await expect(check()).resolves.toEqual({ valid: false, reason: 'outside_schedule' });
  });

  it('rejects an inactive event', async () => {
    await expect(check({ event: { ...event, isActive: false } })).resolves.toEqual({
      valid: false,
      reason: 'event_inactive',
    });
  });

  it('rejects a slot on a blocked date', async () => {
    const start = inDays(3);
    const date = start.toISOString().slice(0, 10);
    findBlocked.mockResolvedValue([{ date, timezone: 'UTC' }]);
    await expect(check({ startTime: start })).resolves.toEqual({
      valid: false,
      reason: 'blocked_date',
    });
  });

  it('rejects a slot beyond the booking window', async () => {
    await expect(check({ startTime: inDays(30) })).resolves.toEqual({
      valid: false,
      reason: 'outside_booking_window',
    });
    expect(validTimes).not.toHaveBeenCalled();
  });

  it('private links skip schedule rules but still respect calendar conflicts', async () => {
    const inactiveFarAway = { event: { ...event, isActive: false }, startTime: inDays(90) };

    await expect(check({ ...inactiveFarAway, hasValidInvite: true })).resolves.toEqual({
      valid: true,
    });
    expect(validTimes).not.toHaveBeenCalled();

    calendarConflict.mockResolvedValue(true);
    await expect(check({ ...inactiveFarAway, hasValidInvite: true })).resolves.toEqual({
      valid: false,
      reason: 'calendar_conflict',
    });
  });

  it('fetches busy times across the before/after buffers', async () => {
    const start = inDays(3);
    await check({ startTime: start });

    const [, range] = mockGetCalendarEventTimes.mock.calls[0];
    expect(range.start.getTime()).toBe(start.getTime() - 10 * 60 * 1000);
    expect(range.end.getTime()).toBe(start.getTime() + 60 * 60 * 1000);
  });

  it('reports a retryable error when the calendar cannot be checked', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockGetCalendarEventTimes.mockRejectedValue(new Error('invalid_grant'));
    await expect(check()).resolves.toEqual({ valid: false, reason: 'availability_unavailable' });

    calendarConflict.mockRejectedValue(new Error('invalid_grant'));
    await expect(check({ hasValidInvite: true })).resolves.toEqual({
      valid: false,
      reason: 'availability_unavailable',
    });
  });
});
