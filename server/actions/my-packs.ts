'use server';

import * as Sentry from '@sentry/nextjs';
import { db } from '@/drizzle/db';
import { PackPurchaseTable } from '@/drizzle/schema';
import { triggerWorkflow } from '@/lib/integrations/email';
import { redisManager } from '@/lib/redis/manager';
import { toRoutingLocale } from '@/lib/utils/locale';
import {
  createMyPacksToken,
  MY_PACKS_COOKIE,
  myPacksLinkPath,
  normalizePackEmail,
  requestedLinkExpiry,
} from '@/lib/utils/server/my-packs-token';
import type { BotIdVerificationResult } from '@/types/botid';
import { checkBotId } from 'botid/server';
import { eq } from 'drizzle-orm';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import crypto from 'node:crypto';

const HOUR_SECONDS = 3600;
const DAY_SECONDS = 24 * HOUR_SECONDS;
/** Links sent to one address. */
const MAX_PER_EMAIL_HOUR = 3;
const MAX_PER_EMAIL_DAY = 6;
/** Requests from one IP address in an hour. */
const MAX_PER_IP_HOUR = 10;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Counts one request against `key` and returns the count in the current
 * window (an hour or a day by the clock). INCR is atomic, so requests sent at
 * the same time cannot all slip under the limit (a separate "check, then
 * record" lets them).
 *
 * Each window has its own counter, so a counter that lost its expiry (Redis
 * failed between the two calls) is never read again: it cannot lock anyone out.
 *
 * When Redis is down, redisManager counts in this instance's memory instead
 * (it logs the error), so the limits hold per instance only. That is on
 * purpose (fail open): a link only ever goes to the inbox it was asked for, so
 * an outage at worst sends its owner a few extra emails, while failing closed
 * would lock every client out of their packs.
 */
async function countRequest(key: string, windowSeconds: number): Promise<number> {
  const windowKey = `${key}:${Math.floor(Date.now() / 1000 / windowSeconds)}`;
  const count = await redisManager.incr(windowKey);
  await redisManager.expire(windowKey, windowSeconds);
  return count;
}

async function isBot(): Promise<boolean> {
  try {
    const result = (await checkBotId({
      advancedOptions: { checkLevel: 'basic' },
    })) as BotIdVerificationResult;
    return result.isBot;
  } catch (error) {
    console.error('BotID check failed for the My packs form:', error);
    Sentry.captureException(error, { tags: { feature: 'my-packs-link' } });
    return false;
  }
}

/**
 * Emails the link that opens the packs bought with the submitted address
 * (form on the My packs page). Clients have no account, so owning the inbox is
 * the proof that the packs are theirs.
 *
 * The answer is the same whether or not the address has packs, and the lookup
 * runs after the response, so the page cannot be used to find out who bought one.
 */
export async function requestMyPacksLink(formData: FormData): Promise<never> {
  const locale = toRoutingLocale(String(formData.get('locale') ?? ''));
  const page = `/${locale}/my-packs`;

  const email = normalizePackEmail(String(formData.get('email') ?? ''));
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) redirect(`${page}?status=invalid`);

  // Before the limits, so a bot cannot use up an address's requests and lock
  // its owner out. If BotID itself fails, the request goes on (the limits
  // still apply), as with Redis above.
  if (await isBot()) {
    console.warn('🚫 Bot detected asking for a My packs link');
    redirect(`${page}?status=unverified`);
  }

  const requestHeaders = await headers();
  const clientIp =
    requestHeaders.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    requestHeaders.get('x-real-ip') ||
    'unknown';
  // No email addresses in Redis keys.
  const emailHash = crypto.createHash('sha256').update(email).digest('hex');

  const [emailHour, emailDay, ipHour] = await Promise.all([
    countRequest(`my-packs-link:email:${emailHash}`, HOUR_SECONDS),
    countRequest(`my-packs-link:email-day:${emailHash}`, DAY_SECONDS),
    countRequest(`my-packs-link:ip:${clientIp}`, HOUR_SECONDS),
  ]);
  if (emailHour > MAX_PER_EMAIL_HOUR || emailDay > MAX_PER_EMAIL_DAY || ipHour > MAX_PER_IP_HOUR) {
    redirect(`${page}?status=limited`);
  }

  after(async () => {
    try {
      const [purchase] = await db
        .select({ id: PackPurchaseTable.id })
        .from(PackPurchaseTable)
        .where(eq(PackPurchaseTable.buyerEmail, email))
        .limit(1);
      if (!purchase) return;

      const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://eleva.care';
      const token = createMyPacksToken({ scope: 'email', email }, requestedLinkExpiry());
      // A failed send is logged and reported to Sentry inside triggerWorkflow.
      await triggerWorkflow({
        workflowId: 'my-packs-link',
        to: { subscriberId: 'guest_my-packs-link', email },
        payload: { myPacksUrl: `${baseUrl}${myPacksLinkPath(locale, token)}`, locale },
      });
    } catch (error) {
      console.error('Failed to send the My packs link:', error);
      Sentry.captureException(error, { tags: { feature: 'my-packs-link' } });
    }
  });

  redirect(`${page}?status=sent`);
}

/** Closes the packs opened from a link (forgets the cookie) and shows the form. */
export async function closeMyPacks(formData: FormData): Promise<never> {
  (await cookies()).delete(MY_PACKS_COOKIE);
  redirect(`/${toRoutingLocale(String(formData.get('locale') ?? ''))}/my-packs`);
}
