'use server';

import * as Sentry from '@sentry/nextjs';
import { db } from '@/drizzle/db';
import { PackPurchaseTable } from '@/drizzle/schema';
import { defaultLocale, type Locale, locales } from '@/lib/i18n/routing';
import { triggerWorkflow } from '@/lib/integrations/email';
import { RateLimitCache } from '@/lib/redis/manager';
import {
  MY_PACKS_LINK_TTL_SECONDS,
  myPacksPath,
  normalizePackEmail,
} from '@/lib/utils/server/my-packs-token';
import { eq } from 'drizzle-orm';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import crypto from 'node:crypto';

const RATE_LIMITS = {
  /** Links sent to one address. */
  EMAIL: { maxAttempts: 3, windowSeconds: 3600 },
  /** Requests from one IP address. */
  IP: { maxAttempts: 10, windowSeconds: 3600 },
} as const;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function toLocale(value: FormDataEntryValue | null): Locale {
  return (locales as readonly string[]).includes(String(value)) ? (value as Locale) : defaultLocale;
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
  const locale = toLocale(formData.get('locale'));
  const page = `/${locale}/my-packs`;

  const email = normalizePackEmail(String(formData.get('email') ?? ''));
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) redirect(page);

  const requestHeaders = await headers();
  const clientIp =
    requestHeaders.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    requestHeaders.get('x-real-ip') ||
    'unknown';
  // No email addresses in Redis keys.
  const emailKey = `my-packs-link:email:${crypto.createHash('sha256').update(email).digest('hex')}`;
  const ipKey = `my-packs-link:ip:${clientIp}`;

  const [emailLimit, ipLimit] = await Promise.all([
    RateLimitCache.checkRateLimit(
      emailKey,
      RATE_LIMITS.EMAIL.maxAttempts,
      RATE_LIMITS.EMAIL.windowSeconds,
    ),
    RateLimitCache.checkRateLimit(ipKey, RATE_LIMITS.IP.maxAttempts, RATE_LIMITS.IP.windowSeconds),
  ]);
  if (!emailLimit.allowed || !ipLimit.allowed) redirect(`${page}?status=limited`);

  await Promise.all([
    RateLimitCache.recordAttempt(emailKey, RATE_LIMITS.EMAIL.windowSeconds),
    RateLimitCache.recordAttempt(ipKey, RATE_LIMITS.IP.windowSeconds),
  ]);

  after(async () => {
    try {
      const [purchase] = await db
        .select({ id: PackPurchaseTable.id })
        .from(PackPurchaseTable)
        .where(eq(PackPurchaseTable.buyerEmail, email))
        .limit(1);
      if (!purchase) return;

      const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://eleva.care';
      // A failed send is logged and reported to Sentry inside triggerWorkflow.
      await triggerWorkflow({
        workflowId: 'my-packs-link',
        to: { subscriberId: 'guest_my-packs-link', email },
        payload: {
          myPacksUrl: `${baseUrl}${myPacksPath(locale, email, MY_PACKS_LINK_TTL_SECONDS.requested)}`,
          locale,
        },
      });
    } catch (error) {
      console.error('Failed to send the My packs link:', error);
      Sentry.captureException(error, { tags: { feature: 'my-packs-link' } });
    }
  });

  redirect(`${page}?status=sent`);
}
