import { verifyPrivateBookingToken } from '@/lib/utils/server/private-booking-token';
import { isValidPrivateBookingInvite } from '@/server/meetings';

jest.mock('@/lib/utils/server/private-booking-token', () => ({
  verifyPrivateBookingToken: jest.fn(),
}));
jest.mock('@/drizzle/db', () => ({ db: {} }));
jest.mock('@/lib/utils/server/audit', () => ({ logAuditEvent: jest.fn() }));
jest.mock('@/lib/integrations/email', () => ({ triggerWorkflow: jest.fn() }));
jest.mock('@/server/googleCalendar', () => ({
  __esModule: true,
  default: { getInstance: jest.fn() },
  createCalendarEvent: jest.fn(),
}));

const verify = verifyPrivateBookingToken as unknown as jest.Mock;
const start = new Date('2099-12-10T10:00:00.000Z');
const booking = {
  eventId: 'evt',
  clerkUserId: 'user_expert',
  startTime: start,
  guestEmail: 'Invited@Example.com ',
};
const payload = { eventId: 'evt', clerkUserId: 'user_expert', startTime: start.toISOString() };

describe('isValidPrivateBookingInvite', () => {
  it('accepts a link without an email lock for any guest', () => {
    verify.mockReturnValue(payload);
    expect(isValidPrivateBookingInvite('token', { ...booking, guestEmail: 'anyone@x.pt' })).toBe(
      true,
    );
  });

  it('accepts the invited guest (case and spaces ignored)', () => {
    verify.mockReturnValue({ ...payload, guestEmail: 'invited@example.com' });
    expect(isValidPrivateBookingInvite('token', booking)).toBe(true);
  });

  it('refuses another guest on a link locked to an email', () => {
    verify.mockReturnValue({ ...payload, guestEmail: 'invited@example.com' });
    expect(isValidPrivateBookingInvite('token', { ...booking, guestEmail: 'other@x.pt' })).toBe(
      false,
    );
  });

  it('refuses a different slot, event or expert', () => {
    verify.mockReturnValue(payload);
    expect(
      isValidPrivateBookingInvite('token', {
        ...booking,
        startTime: new Date('2099-12-10T11:00:00Z'),
      }),
    ).toBe(false);
    expect(isValidPrivateBookingInvite('token', { ...booking, eventId: 'other' })).toBe(false);
  });

  it('refuses a time already past, but honours a checkout made before it started', () => {
    const past = new Date('2020-01-01T10:00:00.000Z');
    verify.mockReturnValue({ ...payload, startTime: past.toISOString() });
    expect(isValidPrivateBookingInvite('token', { ...booking, startTime: past })).toBe(false);
    expect(
      isValidPrivateBookingInvite(
        'token',
        { ...booking, startTime: past },
        { at: new Date('2019-12-31T10:00:00.000Z') },
      ),
    ).toBe(true);
  });
});
