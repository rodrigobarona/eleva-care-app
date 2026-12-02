import {
  createMyPacksToken,
  myPacksPath,
  verifyMyPacksToken,
} from '@/lib/utils/server/my-packs-token';
import { createPrivateBookingToken } from '@/lib/utils/server/private-booking-token';

jest.mock('server-only', () => ({}));
jest.mock('@/config/env', () => ({
  ENV_CONFIG: { PRIVATE_BOOKING_LINK_SECRET: 'test-secret', CLERK_SECRET_KEY: '' },
}));

const HOUR = 3600;
const now = new Date('2026-12-02T12:00:00.000Z');

describe('My packs link tokens', () => {
  it('opens the packs of the address it was issued for', () => {
    const token = createMyPacksToken('  Marta@Example.com ', HOUR, { now });
    expect(verifyMyPacksToken(token, { at: now })).toEqual({ email: 'marta@example.com' });
  });

  it('stops working after it expires', () => {
    const token = createMyPacksToken('marta@example.com', HOUR, { now });
    const justBefore = new Date(now.getTime() + HOUR * 1000);
    const justAfter = new Date(now.getTime() + (HOUR + 1) * 1000);
    expect(verifyMyPacksToken(token, { at: justBefore })).not.toBeNull();
    expect(verifyMyPacksToken(token, { at: justAfter })).toBeNull();
  });

  it('refuses a token whose address was changed', () => {
    const token = createMyPacksToken('marta@example.com', HOUR, { now });
    const signature = token.split('.')[1];
    const forgedBody = Buffer.from(
      JSON.stringify({ e: 'other@example.com', x: Math.floor(now.getTime() / 1000) + HOUR }),
    ).toString('base64url');
    expect(verifyMyPacksToken(`${forgedBody}.${signature}`, { at: now })).toBeNull();
  });

  it('refuses a token with a longer expiry than the one signed', () => {
    const token = createMyPacksToken('marta@example.com', HOUR, { now });
    const signature = token.split('.')[1];
    const forgedBody = Buffer.from(
      JSON.stringify({ e: 'marta@example.com', x: Math.floor(now.getTime() / 1000) + 999 * HOUR }),
    ).toString('base64url');
    expect(verifyMyPacksToken(`${forgedBody}.${signature}`, { at: now })).toBeNull();
  });

  it('refuses a private booking token signed with the same secret', () => {
    // Same body, signed by the other feature: the purpose keeps them apart.
    const body = Buffer.from(
      JSON.stringify({ e: 'marta@example.com', x: Math.floor(now.getTime() / 1000) + HOUR }),
    ).toString('base64url');
    const bookingSignature = createPrivateBookingToken({
      eventId: 'evt',
      clerkUserId: 'user_1',
      startTime: now.toISOString(),
      exp: 0,
    }).split('.')[1];
    expect(verifyMyPacksToken(`${body}.${bookingSignature}`, { at: now })).toBeNull();

    const crypto = jest.requireActual<typeof import('node:crypto')>('node:crypto');
    const unscoped = crypto.createHmac('sha256', 'test-secret').update(body).digest('base64url');
    expect(verifyMyPacksToken(`${body}.${unscoped}`, { at: now })).toBeNull();
  });

  it.each([undefined, null, '', 'abc', 'a.b.c', 'not-base64.sig'])(
    'refuses a malformed token (%p)',
    (token) => {
      expect(verifyMyPacksToken(token)).toBeNull();
    },
  );

  it('builds a localized path that needs no URL encoding', () => {
    const path = myPacksPath('pt', 'marta@example.com', HOUR);
    expect(path).toMatch(/^\/pt\/my-packs\?token=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(path).not.toContain('marta');
    expect(verifyMyPacksToken(path.split('token=')[1])).toEqual({ email: 'marta@example.com' });
  });
});
