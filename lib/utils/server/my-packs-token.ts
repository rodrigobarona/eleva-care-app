import { ENV_CONFIG } from '@/config/env';
import crypto from 'node:crypto';
import 'server-only';

/**
 * @fileoverview Signed links to the "My packs" page.
 *
 * Clients have no account, so the page used to list the packs of any email
 * typed into it. Now it lists them only for a link we sent to that email: the
 * link carries the email and an expiry, signed with HMAC.
 *
 * The secret is the one the private booking links use
 * (`PRIVATE_BOOKING_LINK_SECRET`, falling back to `CLERK_SECRET_KEY`). The
 * purpose below is part of what is signed, so a token made for one of the two
 * features never verifies for the other.
 */

const SECRET = ENV_CONFIG.PRIVATE_BOOKING_LINK_SECRET || ENV_CONFIG.CLERK_SECRET_KEY;
const PURPOSE = 'my-packs:v1';

const DAY_SECONDS = 24 * 60 * 60;

export const MY_PACKS_LINK_TTL_SECONDS = {
  /** Links in the emails about a pack. A pack is valid for 365 days at most. */
  packEmail: 400 * DAY_SECONDS,
  /** A link someone asked for on the page, or the one on the purchase success page. */
  requested: DAY_SECONDS,
} as const;

interface MyPacksTokenBody {
  /** Buyer email, trimmed and lower-cased (as stored in `pack_purchases`). */
  e: string;
  /** Expiry as Unix epoch seconds. */
  x: number;
}

export function normalizePackEmail(email: string): string {
  return email.trim().toLowerCase();
}

function sign(body: string): string {
  return crypto.createHmac('sha256', SECRET).update(`${PURPOSE}.${body}`).digest('base64url');
}

/**
 * Creates a token that opens the packs bought with `email` for `ttlSeconds`.
 * Throws if no signing secret is configured, so a forgeable token is never issued.
 */
export function createMyPacksToken(
  email: string,
  ttlSeconds: number,
  { now = new Date() }: { now?: Date } = {},
): string {
  if (!SECRET) {
    throw new Error(
      'Cannot create a My packs link: PRIVATE_BOOKING_LINK_SECRET (or CLERK_SECRET_KEY) is not configured',
    );
  }

  const payload: MyPacksTokenBody = {
    e: normalizePackEmail(email),
    x: Math.floor(now.getTime() / 1000) + ttlSeconds,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${sign(body)}`;
}

/**
 * Returns the email a token was issued for when its signature is valid and it
 * had not expired at `at` (default: now), otherwise `null`.
 */
export function verifyMyPacksToken(
  token: string | null | undefined,
  { at = new Date() }: { at?: Date } = {},
): { email: string } | null {
  if (!token || !SECRET) return null;

  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [body, signature] = parts;
  const signatureBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(sign(body));
  if (
    signatureBuffer.length !== expectedBuffer.length ||
    !crypto.timingSafeEqual(signatureBuffer, expectedBuffer)
  ) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as MyPacksTokenBody;
    if (typeof payload?.e !== 'string' || !payload.e || typeof payload.x !== 'number') return null;
    if (at.getTime() / 1000 > payload.x) return null;
    return { email: payload.e };
  } catch {
    return null;
  }
}

/**
 * Path of the "My packs" page for `email`, e.g. `/pt/my-packs?token=…`.
 * `locale` is a routing locale (`en`, `es`, `pt`, `pt-BR`).
 */
export function myPacksPath(locale: string, email: string, ttlSeconds: number): string {
  return `/${locale}/my-packs?token=${createMyPacksToken(email, ttlSeconds)}`;
}
