import { db } from '@/drizzle/db';
import { createMeeting } from '@/server/actions/meetings';
import { createMeetingRecord } from '@/server/meetings';

// Uses the global `jest` (not the @jest/globals import) so next/jest hoists
// these mocks above the imports.
jest.mock('@/drizzle/db', () => ({
  db: { query: { EventTable: { findFirst: jest.fn() } } },
}));

jest.mock('@/server/meetings', () => ({
  createMeetingRecord: jest.fn(),
}));

const findEvent = db.query.EventTable.findFirst as unknown as jest.Mock;
const createMeetingRecordMock = createMeetingRecord as unknown as jest.Mock;

const baseInput = {
  eventId: '123e4567-e89b-12d3-a456-426614174000',
  clerkUserId: 'user_expert',
  guestEmail: 'guest@example.com',
  guestName: 'Guest',
  timezone: 'Europe/Lisbon',
  // Relative to now: the real schema rejects start times in the past.
  startTime: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  locale: 'en',
};

describe('createMeeting public action', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    createMeetingRecordMock.mockResolvedValue({ error: false, meeting: { id: 'm1' } });
  });

  it('refuses paid events without calling the booking logic', async () => {
    findEvent.mockResolvedValue({ price: 8000 });

    const result = await createMeeting({
      ...baseInput,
      stripePaymentStatus: 'succeeded',
      stripeSessionId: 'cs_fake',
    });

    expect(result).toMatchObject({ error: true, code: 'PAYMENT_REQUIRED' });
    expect(createMeetingRecordMock).not.toHaveBeenCalled();
  });

  it('books free events and strips any Stripe fields sent by the caller', async () => {
    findEvent.mockResolvedValue({ price: 0 });

    const result = await createMeeting({
      ...baseInput,
      stripePaymentIntentId: 'pi_fake',
      stripeSessionId: 'cs_fake',
      stripePaymentStatus: 'succeeded',
      stripeAmount: 8000,
      stripeApplicationFeeAmount: 1200,
    });

    expect(result).toMatchObject({ error: false });
    expect(createMeetingRecordMock).toHaveBeenCalledTimes(1);
    const passed = createMeetingRecordMock.mock.calls[0][0] as Record<string, unknown>;
    expect(passed).not.toHaveProperty('stripePaymentIntentId');
    expect(passed).not.toHaveProperty('stripeSessionId');
    expect(passed).not.toHaveProperty('stripePaymentStatus');
    expect(passed).not.toHaveProperty('stripeAmount');
    expect(passed).not.toHaveProperty('stripeApplicationFeeAmount');
    expect(passed).toMatchObject({ eventId: baseInput.eventId, guestEmail: baseInput.guestEmail });
  });

  it('returns EVENT_NOT_FOUND when the event does not belong to the expert', async () => {
    findEvent.mockResolvedValue(undefined);

    const result = await createMeeting(baseInput);

    expect(result).toMatchObject({ error: true, code: 'EVENT_NOT_FOUND' });
    expect(createMeetingRecordMock).not.toHaveBeenCalled();
  });

  it('returns UNEXPECTED_ERROR instead of throwing when the event lookup fails', async () => {
    findEvent.mockRejectedValue(new Error('db down'));
    jest.spyOn(console, 'error').mockImplementation(() => {});

    const result = await createMeeting(baseInput);

    expect(result).toMatchObject({ error: true, code: 'UNEXPECTED_ERROR' });
    expect(createMeetingRecordMock).not.toHaveBeenCalled();
  });

  it('returns VALIDATION_ERROR for malformed input', async () => {
    const result = await createMeeting({ ...baseInput, guestEmail: 'not-an-email' });

    expect(result).toMatchObject({ error: true, code: 'VALIDATION_ERROR' });
    expect(findEvent).not.toHaveBeenCalled();
  });
});
