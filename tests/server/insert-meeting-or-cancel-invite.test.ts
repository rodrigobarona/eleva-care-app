import GoogleCalendarService from '@/server/googleCalendar';
import { insertMeetingOrCancelInvite } from '@/server/meetings';

const mockDeleteCalendarEvent = jest.fn();
jest.mock('@/server/googleCalendar', () => ({
  __esModule: true,
  default: { getInstance: () => ({ deleteCalendarEvent: mockDeleteCalendarEvent }) },
  createCalendarEvent: jest.fn(),
}));
jest.mock('@/drizzle/db', () => ({ db: {} }));
jest.mock('@/lib/utils/server/audit', () => ({ logAuditEvent: jest.fn() }));
jest.mock('@/lib/integrations/email', () => ({ triggerWorkflow: jest.fn() }));

describe('insertMeetingOrCancelInvite', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(GoogleCalendarService).toBeDefined();
  });

  it('returns the inserted rows and leaves the invite alone on success', async () => {
    await expect(
      insertMeetingOrCancelInvite('gcal_1', 'user_expert', async () => [{ id: 'm1' }]),
    ).resolves.toEqual([{ id: 'm1' }]);
    expect(mockDeleteCalendarEvent).not.toHaveBeenCalled();
  });

  it('deletes the invite and rethrows when the insert fails', async () => {
    const failure = new Error('connection pool exhausted');
    await expect(
      insertMeetingOrCancelInvite('gcal_1', 'user_expert', async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(mockDeleteCalendarEvent).toHaveBeenCalledWith('user_expert', 'gcal_1');
  });

  it('still rethrows the insert error when deleting the invite also fails', async () => {
    mockDeleteCalendarEvent.mockRejectedValueOnce(new Error('google down'));
    const failure = new Error('insert failed');
    await expect(
      insertMeetingOrCancelInvite('gcal_1', 'user_expert', async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
  });

  it('does nothing extra when no invite was created', async () => {
    await expect(
      insertMeetingOrCancelInvite(null, 'user_expert', async () => {
        throw new Error('insert failed');
      }),
    ).rejects.toThrow('insert failed');
    expect(mockDeleteCalendarEvent).not.toHaveBeenCalled();
  });
});
