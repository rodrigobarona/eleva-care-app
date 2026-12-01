import { ENV_HELPERS } from '@/config/env';
import { getCachedUserById } from '@/lib/cache/clerk-cache';
import { toRoutingLocale } from '@/lib/utils/locale';
import { createPrivateBookingToken } from '@/lib/utils/server/private-booking-token';
import { createShortLink } from '@/lib/utils/server/short-links';
import 'server-only';

/**
 * Signs a private booking link for one exact time of an expert's event and
 * returns it as a short eleva.care/i/<code> link (the signed URL is long).
 * Callers must have checked that `clerkUserId` owns `event`.
 *
 * Returns null when link signing isn't configured.
 */
export async function signPrivateBookingLink({
  clerkUserId,
  event,
  username,
  start,
  expiryDays = 7,
  guestEmail,
  locale,
}: {
  clerkUserId: string;
  event: { id: string; slug: string };
  /** The expert's username when the caller has it; otherwise read from Clerk. */
  username?: string;
  start: Date;
  expiryDays?: number;
  guestEmail?: string;
  /** The client's language (en/pt/br/es): the link opens the booking page in it. */
  locale?: string | null;
}): Promise<{ url: string; longUrl: string; expiresAt: Date } | null> {
  // The link stops working once the session has started.
  const exp = Math.min(
    Math.floor(Date.now() / 1000) + expiryDays * 24 * 60 * 60,
    Math.floor(start.getTime() / 1000),
  );

  let token: string;
  try {
    token = createPrivateBookingToken({
      eventId: event.id,
      clerkUserId,
      startTime: start.toISOString(),
      exp,
      guestEmail,
    });
  } catch (error) {
    console.error('Failed to create private booking token:', error);
    return null;
  }

  const handle = username ?? (await getCachedUserById(clerkUserId))?.username;
  if (!handle) {
    console.error('Private booking link: no username for expert', { clerkUserId });
    return null;
  }

  // English has no prefix (localePrefix 'as-needed'); others open in their language.
  const routingLocale = locale ? toRoutingLocale(locale) : 'en';
  const prefix = routingLocale === 'en' ? '' : `/${routingLocale}`;
  const longUrl = `${ENV_HELPERS.getBaseUrl()}${prefix}/${handle}/${event.slug}?invite=${encodeURIComponent(token)}`;
  const expiresAt = new Date(exp * 1000);
  try {
    const url = await createShortLink(longUrl, { createdBy: clerkUserId, expiresAt });
    return { url, longUrl, expiresAt };
  } catch (error) {
    // The long link works just as well; it's only harder to share.
    console.error('Failed to create a short private booking link:', error);
    return { url: longUrl, longUrl, expiresAt };
  }
}
