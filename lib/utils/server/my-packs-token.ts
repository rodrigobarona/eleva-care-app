import { ENV_CONFIG } from '@/config/env';
import crypto from 'node:crypto';
import 'server-only';

/**
 * @fileoverview Signed links to the "My packs" page.
 *
 * Clients have no account, so the page used to list the packs of any email
 * typed into it. Now it lists them only for a link we emailed:
 *
 * - The emails about one pack (purchase confirmation, session used) carry a
 *   link to that one purchase. Whoever has the email already has its booking
 *   code, so the link shows them nothing more.
 * - A link asked for on the page goes to the typed address and opens every
 *   pack bought with it: owning the inbox is the proof.
 *
 * A link opens `/api/my-packs/open`, which moves the token into an http-only
 * cookie and redirects to the page, so the token is never part of a page URL
 * (page URLs are sent to analytics and error tracking).
 *
 * The secret is the one the private booking links use
 * (`PRIVATE_BOOKING_LINK_SECRET`, falling back to `CLERK_SECRET_KEY`). The
 * purpose below is part of what is signed, so a token made for one of the two
 * features never verifies for the other. Changing the secret ends every link
 * already sent; the page then offers to email a new one.
 */

const SECRET = ENV_CONFIG.PRIVATE_BOOKING_LINK_SECRET || ENV_CONFIG.CLERK_SECRET_KEY;
const PURPOSE = 'my-packs:v1';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Cookie that holds the token once a link has been opened. */
export const MY_PACKS_COOKIE = 'eleva_my_packs';
/** How long an opened link keeps the page open in that browser. */
export const MY_PACKS_COOKIE_MAX_AGE_SECONDS = 24 * 60 * 60;

export type MyPacksAccess =
  /** Every pack bought with this address (trimmed, lower-cased, as stored). */
  { scope: 'email'; email: string } | { scope: 'purchase'; purchaseId: string };

interface MyPacksTokenBody {
  /** Buyer email (scope `email`). */
  e?: string;
  /** `pack_purchases.id` (scope `purchase`). */
  p?: string;
  /** Expiry as Unix epoch seconds. */
  x: number;
}

export function normalizePackEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Expiry of a link someone asked for on the page: 24 hours. */
export function requestedLinkExpiry(now: Date = new Date()): Date {
  return new Date(now.getTime() + DAY_MS);
}

/**
 * Expiry of the link in the emails about one purchase: 30 days after the pack
 * ends (packs are valid for 365 days at most), or 5 years after it was bought
 * when the purchase has no end date. The same purchase always gets the same
 * expiry, so a resent email is byte-for-byte the one already sent.
 */
export function purchaseLinkExpiry(
  packExpiresAt: Date | null | undefined,
  purchasedAt: Date,
): Date {
  return packExpiresAt
    ? new Date(packExpiresAt.getTime() + 30 * DAY_MS)
    : new Date(purchasedAt.getTime() + 5 * 365 * DAY_MS);
}

function sign(body: string): string {
  return crypto.createHmac('sha256', SECRET).update(`${PURPOSE}.${body}`).digest('base64url');
}

/**
 * Creates a token that opens `access` until `expiresAt`. Throws if no signing
 * secret is configured, so a forgeable token is never issued.
 */
export function createMyPacksToken(access: MyPacksAccess, expiresAt: Date): string {
  if (!SECRET) {
    throw new Error(
      'Cannot create a My packs link: PRIVATE_BOOKING_LINK_SECRET (or CLERK_SECRET_KEY) is not configured',
    );
  }

  const x = Math.floor(expiresAt.getTime() / 1000);
  const payload: MyPacksTokenBody =
    access.scope === 'email'
      ? { e: normalizePackEmail(access.email), x }
      : { p: access.purchaseId, x };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${sign(body)}`;
}

/**
 * Returns what a token opens when its signature is valid and it had not
 * expired at `at` (default: now), otherwise `null`.
 */
export function verifyMyPacksToken(
  token: string | null | undefined,
  { at = new Date() }: { at?: Date } = {},
): (MyPacksAccess & { expiresAt: Date }) | null {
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
    if (typeof payload?.x !== 'number' || at.getTime() / 1000 > payload.x) return null;

    const expiresAt = new Date(payload.x * 1000);
    if (typeof payload.e === 'string' && payload.e) {
      return { scope: 'email', email: payload.e, expiresAt };
    }
    if (typeof payload.p === 'string' && payload.p) {
      return { scope: 'purchase', purchaseId: payload.p, expiresAt };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Path of the link that opens the page for `token`.
 * `locale` is a routing locale (`en`, `es`, `pt`, `pt-BR`).
 */
export function myPacksLinkPath(locale: string, token: string): string {
  return `/api/my-packs/open?locale=${encodeURIComponent(locale)}&token=${token}`;
}
