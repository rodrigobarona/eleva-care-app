import {
  createMyPacksToken,
  myPacksLinkPath,
  purchaseLinkExpiry,
  requestedLinkExpiry,
  verifyMyPacksToken,
} from '@/lib/utils/server/my-packs-token';
import { createPrivateBookingToken } from '@/lib/utils/server/private-booking-token';

jest.mock('server-only', () => ({}));
jest.mock('@/config/env', () => ({
  ENV_CONFIG: { PRIVATE_BOOKING_LINK_SECRET: 'test-secret', CLERK_SECRET_KEY: '' },
}));

const DAY_MS = 24 * 60 * 60 * 1000;
const now = new Date('2026-12-02T12:00:00.000Z');
const inOneHour = new Date(now.getTime() + 3600 * 1000);
const PURCHASE_ID = '123e4567-e89b-12d3-a456-426614174000';

function forge(body: Record<string, unknown>, signature: string) {
  return `${Buffer.from(JSON.stringify(body)).toString('base64url')}.${signature}`;
}

describe('My packs link tokens', () => {
  it('opens every pack of the address it was issued for', () => {
    const token = createMyPacksToken({ scope: 'email', email: '  Marta@Example.com ' }, inOneHour);
    expect(verifyMyPacksToken(token, { at: now })).toEqual({
      scope: 'email',
      email: 'marta@example.com',
      expiresAt: inOneHour,
    });
  });

  it('opens one purchase only when issued for a purchase', () => {
    const token = createMyPacksToken({ scope: 'purchase', purchaseId: PURCHASE_ID }, inOneHour);
    expect(verifyMyPacksToken(token, { at: now })).toEqual({
      scope: 'purchase',
      purchaseId: PURCHASE_ID,
      expiresAt: inOneHour,
    });
  });

  it('stops working after it expires', () => {
    const token = createMyPacksToken({ scope: 'email', email: 'marta@example.com' }, inOneHour);
    expect(verifyMyPacksToken(token, { at: inOneHour })).not.toBeNull();
    expect(verifyMyPacksToken(token, { at: new Date(inOneHour.getTime() + 1000) })).toBeNull();
  });

  it('refuses a token whose address, purchase or expiry was changed', () => {
    const x = Math.floor(inOneHour.getTime() / 1000);
    const signature = createMyPacksToken(
      { scope: 'email', email: 'marta@example.com' },
      inOneHour,
    ).split('.')[1];

    // Unchanged body: the signature is the right one.
    expect(
      verifyMyPacksToken(forge({ e: 'marta@example.com', x }, signature), { at: now }),
    ).not.toBeNull();
    expect(
      verifyMyPacksToken(forge({ e: 'other@example.com', x }, signature), { at: now }),
    ).toBeNull();
    expect(verifyMyPacksToken(forge({ p: PURCHASE_ID, x }, signature), { at: now })).toBeNull();
    expect(
      verifyMyPacksToken(forge({ e: 'marta@example.com', x: x + 999999 }, signature), { at: now }),
    ).toBeNull();
  });

  it('refuses a private booking token signed with the same secret', () => {
    // Same body, signed by the other feature: the purpose keeps them apart.
    const body = { e: 'marta@example.com', x: Math.floor(inOneHour.getTime() / 1000) };
    const bookingSignature = createPrivateBookingToken({
      eventId: 'evt',
      clerkUserId: 'user_1',
      startTime: now.toISOString(),
      exp: 0,
    }).split('.')[1];
    expect(verifyMyPacksToken(forge(body, bookingSignature), { at: now })).toBeNull();

    const crypto = jest.requireActual<typeof import('node:crypto')>('node:crypto');
    const encoded = Buffer.from(JSON.stringify(body)).toString('base64url');
    const unscoped = crypto.createHmac('sha256', 'test-secret').update(encoded).digest('base64url');
    expect(verifyMyPacksToken(`${encoded}.${unscoped}`, { at: now })).toBeNull();
  });

  it.each([undefined, null, '', 'abc', 'a.b.c', 'not-base64.sig'])(
    'refuses a malformed token (%p)',
    (token) => {
      expect(verifyMyPacksToken(token)).toBeNull();
    },
  );

  it('builds a link through the open route, without the address in it', () => {
    const token = createMyPacksToken({ scope: 'email', email: 'marta@example.com' }, inOneHour);
    const path = myPacksLinkPath('pt-BR', token);
    expect(path).toMatch(
      /^\/api\/my-packs\/open\?locale=pt-BR&token=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/,
    );
    expect(path).not.toContain('marta');
  });

  it('gives a requested link 24 hours', () => {
    expect(requestedLinkExpiry(now).getTime() - now.getTime()).toBe(DAY_MS);
  });

  it('gives the link to a purchase 30 days past the end of the pack, the same every time', () => {
    const packEnd = new Date('2027-06-01T00:00:00.000Z');
    const bought = new Date('2026-12-02T10:00:00.000Z');
    expect(purchaseLinkExpiry(packEnd, bought)).toEqual(new Date('2027-07-01T00:00:00.000Z'));
    expect(purchaseLinkExpiry(packEnd, bought)).toEqual(purchaseLinkExpiry(packEnd, new Date()));

    // A purchase with no end date: 5 years from the day it was bought.
    expect(purchaseLinkExpiry(null, bought).getTime() - bought.getTime()).toBe(5 * 365 * DAY_MS);

    // Signed twice, the token is identical: a resent email does not change.
    const access = { scope: 'purchase', purchaseId: PURCHASE_ID } as const;
    expect(createMyPacksToken(access, purchaseLinkExpiry(packEnd, bought))).toBe(
      createMyPacksToken(access, purchaseLinkExpiry(packEnd, bought)),
    );
  });
});
