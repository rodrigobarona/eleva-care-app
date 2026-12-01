import { ENV_HELPERS } from '@/config/env';
import { db } from '@/drizzle/db';
import { ShortLinkTable } from '@/drizzle/schema';
import { randomInt } from 'node:crypto';
import 'server-only';

/** Lowercase letters and digits without look-alikes (0/o, 1/l/i). */
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const CODE_LENGTH = 7;

function randomCode() {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

export function isShortLinkCode(value: string) {
  return value.length === CODE_LENGTH && [...value].every((char) => ALPHABET.includes(char));
}

/**
 * Stores `targetUrl` under a short code and returns eleva.care/i/<code>. The
 * target must be on Eleva's own site (no open redirects).
 */
export async function createShortLink(
  targetUrl: string,
  { createdBy, expiresAt }: { createdBy?: string; expiresAt?: Date } = {},
): Promise<string> {
  const baseUrl = ENV_HELPERS.getBaseUrl();
  if (new URL(targetUrl).origin !== new URL(baseUrl).origin) {
    throw new Error('Short links can only point to Eleva Care');
  }
  // 31^7 ≈ 27 billion codes: a collision is very unlikely; retry if it happens.
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomCode();
    const inserted = await db
      .insert(ShortLinkTable)
      .values({ code, targetUrl, createdBy, expiresAt })
      .onConflictDoNothing()
      .returning({ code: ShortLinkTable.code });
    if (inserted.length > 0) return `${baseUrl}/i/${code}`;
  }
  throw new Error('Could not create a short link');
}
