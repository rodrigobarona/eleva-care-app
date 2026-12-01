import type { ContentLocale } from '@/lib/i18n/content';
import { logger } from '@/lib/utils/logger';
import type Stripe from 'stripe';

/**
 * The client's language as we store it (meetings / slot_reservations /
 * pack_purchases / booking_requests `.locale`): one of en, pt, br, es.
 *
 * Accepts what the site and Stripe send: routing locales (`pt-BR`), BCP 47
 * tags (`pt-PT`, `es-AR`, `en-US`, `pt_BR`) and our own codes. Brazilian
 * Portuguese stays `br` (never collapsed to `pt`). Returns null when nothing
 * was given, so a missing language isn't recorded as English.
 */
export function toBookingLocale(input: string | null | undefined): ContentLocale | null {
  const value = input?.trim().toLowerCase().replace('_', '-');
  if (!value) return null;
  if (value === 'br' || value === 'pt-br') return 'br';
  if (value === 'pt' || value.startsWith('pt-')) return 'pt';
  if (value === 'es' || value.startsWith('es-')) return 'es';
  return 'en';
}

/** Like {@link toBookingLocale}, with English when nothing was given. */
export function bookingLocaleOrEnglish(input: string | null | undefined): ContentLocale {
  return toBookingLocale(input) ?? 'en';
}

/** The site's URL prefix for a stored locale (`br` pages live under `/pt-BR`). */
export function toRoutingLocale(input: string | null | undefined): 'en' | 'es' | 'pt' | 'pt-BR' {
  const locale = bookingLocaleOrEnglish(input);
  return locale === 'br' ? 'pt-BR' : locale;
}

/**
 * Extract the client's locale from payment intent metadata, normalized to
 * en / pt / br / es.
 *
 * Checks, in order:
 * 1. Meeting metadata JSON (paymentIntent.metadata.meeting → `locale` or `loc`)
 * 2. Direct metadata (paymentIntent.metadata.locale / .loc)
 * 3. Default fallback ('en')
 *
 * Prefer the stored `meetings.locale` / `slot_reservations.locale` when a row
 * is at hand; this is for paths that only have the PaymentIntent.
 *
 * @example
 * ```typescript
 * const paymentIntent = await stripe.paymentIntents.retrieve(id);
 * const locale = extractLocaleFromPaymentIntent(paymentIntent); // 'br' for 'pt-BR'
 * ```
 */
export function extractLocaleFromPaymentIntent(paymentIntent: Stripe.PaymentIntent): ContentLocale {
  try {
    if (paymentIntent.metadata?.meeting) {
      const meetingData = JSON.parse(paymentIntent.metadata.meeting) as {
        locale?: unknown;
        loc?: unknown;
      };
      const fromMeeting =
        typeof meetingData.locale === 'string'
          ? meetingData.locale
          : typeof meetingData.loc === 'string'
            ? meetingData.loc
            : undefined;
      const locale = toBookingLocale(fromMeeting);
      if (locale) {
        logger.info('Using locale from payment intent meeting metadata', {
          paymentIntentId: paymentIntent.id,
          locale,
          source: 'meeting_metadata',
        });
        return locale;
      }
    }

    const direct = toBookingLocale(paymentIntent.metadata?.locale || paymentIntent.metadata?.loc);
    if (direct) {
      logger.info('Using locale from payment intent direct metadata', {
        paymentIntentId: paymentIntent.id,
        locale: direct,
        source: 'direct_metadata',
      });
      return direct;
    }

    logger.info('No locale found in payment intent metadata, using default', {
      paymentIntentId: paymentIntent.id,
      locale: 'en',
      source: 'default_fallback',
    });
    return 'en';
  } catch (error) {
    logger.error('Error extracting locale from payment intent metadata', {
      paymentIntentId: paymentIntent.id,
      error: error instanceof Error ? error.message : String(error),
    });
    return 'en';
  }
}
