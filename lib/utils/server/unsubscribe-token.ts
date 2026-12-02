import { ENV_CONFIG, ENV_HELPERS } from '@/config/env';
import crypto from 'node:crypto';
import 'server-only';

/**
 * Unsubscribe links for marketing emails (campaigns): the token is an
 * HMAC-SHA256 of the lowercased address, so a link only works for the
 * address it was sent to and never expires.
 *
 * The secret is `UNSUBSCRIBE_SECRET`. Links never expire, so in production
 * it must be its own secret: one shared with another feature (and rotated or
 * removed with it, e.g. CLERK_SECRET_KEY in the WorkOS move) would break
 * every link already sent. Elsewhere it falls back like the private booking
 * links (`PRIVATE_BOOKING_LINK_SECRET`, then `CLERK_SECRET_KEY`).
 */

function getSecret(): string {
  if (process.env.VERCEL_ENV === 'production') return ENV_CONFIG.UNSUBSCRIBE_SECRET || '';
  return (
    ENV_CONFIG.UNSUBSCRIBE_SECRET ||
    ENV_CONFIG.PRIVATE_BOOKING_LINK_SECRET ||
    ENV_CONFIG.CLERK_SECRET_KEY
  );
}

export function normalizeUnsubscribeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Throws when no secret is configured (an unsigned link would be forgeable). */
export function signUnsubscribeToken(email: string): string {
  const secret = getSecret();
  if (!secret) {
    throw new Error(
      'Cannot sign unsubscribe links: UNSUBSCRIBE_SECRET (or PRIVATE_BOOKING_LINK_SECRET / CLERK_SECRET_KEY) is not configured',
    );
  }
  return crypto
    .createHmac('sha256', secret)
    .update(normalizeUnsubscribeEmail(email))
    .digest('base64url');
}

/** Constant-time check that `token` was signed for `email`. */
export function verifyUnsubscribeToken(
  email: string | null | undefined,
  token: string | null | undefined,
): boolean {
  if (!email || !token || !getSecret()) return false;
  const expected = Buffer.from(signUnsubscribeToken(email));
  const given = Buffer.from(token);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

/**
 * The link in the email footer and the `List-Unsubscribe` header (the same
 * URL answers the one-click POST). `l` picks the page's language.
 */
export function buildUnsubscribeUrl(
  email: string,
  { locale, baseUrl = ENV_HELPERS.getBaseUrl() }: { locale: 'pt' | 'en'; baseUrl?: string },
): string {
  const address = normalizeUnsubscribeEmail(email);
  const params = new URLSearchParams({ e: address, t: signUnsubscribeToken(address), l: locale });
  return `${baseUrl.replace(/\/$/, '')}/api/unsubscribe?${params.toString()}`;
}

/** Headers that let mail apps offer "Unsubscribe" (RFC 2369 + RFC 8058 one-click). */
export function listUnsubscribeHeaders(unsubscribeUrl: string): Record<string, string> {
  return {
    'List-Unsubscribe': `<${unsubscribeUrl}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}
