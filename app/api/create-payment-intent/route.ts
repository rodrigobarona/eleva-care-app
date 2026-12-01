import {
  calculateApplicationFee,
  DEFAULT_COUNTRY,
  getMinimumPayoutDelay,
  isAuthoritativePriceMatch,
  STRIPE_CONFIG,
} from '@/config/stripe';
import { db } from '@/drizzle/db';
import { EventTable, MeetingTable, SlotReservationTable } from '@/drizzle/schema';
import { PAYMENT_TRANSFER_STATUS_PENDING } from '@/lib/constants/payment-transfers';
import {
  getOrCreateStripeCustomer,
  stripe,
  toStripeCheckoutLocale,
} from '@/lib/integrations/stripe';
import { guestNotesToMetadata, MAX_GUEST_NOTES_LENGTH } from '@/lib/payments/booking-notes';
import { ensureEventStripeProduct } from '@/lib/payments/event-product';
import { FormCache, RateLimitCache } from '@/lib/redis/manager';
import { toBookingLocale } from '@/lib/utils/locale';
import { localizeEventName } from '@/server/localized-content';
import {
  isPrivateLinkForAnotherGuest,
  isValidPrivateBookingInvite,
  validateBookingSlot,
} from '@/server/meetings';
import { formatInTimeZone } from 'date-fns-tz';
import { and, eq, gt, isNull, lt, notInArray, or, sql } from 'drizzle-orm';
import { getTranslations } from 'next-intl/server';
import { after } from 'next/server';
import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import { z } from 'zod';

const checkoutRequestSchema = z.object({
  eventId: z.string().uuid(),
  clerkUserId: z.string().min(1),
  price: z.number().int().positive(),
  meetingData: z.object({
    // Short enough that the `meeting` metadata value stays under Stripe's
    // 500-character limit (see createSharedMetadata).
    guestEmail: z.string().email().max(120),
    guestName: z.string().trim().min(1).max(100),
    guestPhone: z.string().max(30).optional(),
    startTime: z.string().min(1),
    guestNotes: z.string().max(MAX_GUEST_NOTES_LENGTH).optional(),
    timezone: z.string().optional(),
    locale: z.string().optional(),
    duration: z.number().optional(),
    date: z.string().optional(),
    startTimeFormatted: z.string().optional(),
  }),
  username: z.string().min(1),
  eventSlug: z.string().min(1),
  inviteToken: z.string().optional(),
});

/** A meeting that still holds its slot: anything but a failed or refunded payment. */
const meetingHoldsSlot = or(
  isNull(MeetingTable.stripePaymentStatus),
  notInArray(MeetingTable.stripePaymentStatus, ['failed', 'refunded']),
);

/** Statuses of a checkout that was completed but not paid yet (a voucher). */
const PENDING_PAYMENT_STATUSES: string[] = ['pending', 'processing'];

// Short TTL (seconds) for the FormCache `processing` state. Acts as a
// transient lock so a dropped/errored request only blocks the same
// (eventId, guestEmail, startTime) briefly. `completed` and `failed`
// states keep the normal FORM_DEFAULT_TTL_SECONDS from lib/redis/manager.ts.
const FORM_PROCESSING_TTL_SECONDS = 30;

// Cooldown (seconds) before the same (eventId, guestEmail, startTime) can
// re-attempt after a slot reservation error (409). Short enough that a
// user-initiated retry (going back to step 2 and clicking again) is never
// blocked, but long enough to absorb an automated prefetch retry storm.
const SLOT_ERROR_COOLDOWN_SECONDS = 10;

// Payment rate limiting configuration (stricter than identity verification)
const PAYMENT_RATE_LIMITS = {
  // User-based limits (very strict for financial operations)
  USER: {
    maxAttempts: 5,
    windowSeconds: 900, // 15 minutes
    description: 'per user per 15 minutes',
  },
  // IP-based limits (abuse prevention)
  IP: {
    maxAttempts: 20,
    windowSeconds: 900, // 15 minutes
    description: 'per IP per 15 minutes',
  },
  // Global system protection
  GLOBAL: {
    maxAttempts: 1000,
    windowSeconds: 60, // 1 minute
    description: 'system-wide per minute',
  },
  // Daily user limits (additional protection)
  USER_DAILY: {
    maxAttempts: 20,
    windowSeconds: 86400, // 24 hours
    description: 'per user per day',
  },
} as const;

/**
 * Enhanced payment rate limiting with multi-layer protection
 * Implements stricter limits for financial operations
 */
async function checkPaymentRateLimits(userIdentifier: string, clientIP: string) {
  try {
    // Layer 1: User-based rate limiting (strictest - 15 minute window)
    // userIdentifier can be either "userId" or "guest:email"
    const userLimit = await RateLimitCache.checkRateLimit(
      `payment:${userIdentifier}`, // This will create "payment:guest:email" or "payment:userId"
      PAYMENT_RATE_LIMITS.USER.maxAttempts,
      PAYMENT_RATE_LIMITS.USER.windowSeconds,
    );

    if (!userLimit.allowed) {
      return {
        allowed: false,
        reason: 'user_limit_exceeded',
        message: `Too many payment attempts. You can try again in ${Math.ceil((userLimit.resetTime - Date.now()) / 1000)} seconds.`,
        resetTime: userLimit.resetTime,
        remaining: userLimit.remaining,
        limit: `${PAYMENT_RATE_LIMITS.USER.maxAttempts} ${PAYMENT_RATE_LIMITS.USER.description}`,
      };
    }

    // Layer 2: Daily user limits (additional fraud protection)
    const userDailyLimit = await RateLimitCache.checkRateLimit(
      `payment:daily:${userIdentifier}`, // Consistent naming: "payment:daily:guest:email" or "payment:daily:userId"
      PAYMENT_RATE_LIMITS.USER_DAILY.maxAttempts,
      PAYMENT_RATE_LIMITS.USER_DAILY.windowSeconds,
    );

    if (!userDailyLimit.allowed) {
      return {
        allowed: false,
        reason: 'user_daily_limit_exceeded',
        message:
          'Daily payment attempt limit reached. Please try again tomorrow or contact support if you need assistance.',
        resetTime: userDailyLimit.resetTime,
        remaining: userDailyLimit.remaining,
        limit: `${PAYMENT_RATE_LIMITS.USER_DAILY.maxAttempts} ${PAYMENT_RATE_LIMITS.USER_DAILY.description}`,
      };
    }

    // Layer 3: IP-based rate limiting (abuse prevention)
    const ipLimit = await RateLimitCache.checkRateLimit(
      `payment:ip:${clientIP}`,
      PAYMENT_RATE_LIMITS.IP.maxAttempts,
      PAYMENT_RATE_LIMITS.IP.windowSeconds,
    );

    if (!ipLimit.allowed) {
      return {
        allowed: false,
        reason: 'ip_limit_exceeded',
        message: `Too many payment attempts from this location. Please try again in ${Math.ceil((ipLimit.resetTime - Date.now()) / 1000)} seconds.`,
        resetTime: ipLimit.resetTime,
        remaining: ipLimit.remaining,
        limit: `${PAYMENT_RATE_LIMITS.IP.maxAttempts} ${PAYMENT_RATE_LIMITS.IP.description}`,
      };
    }

    // Layer 4: Global system protection
    const globalLimit = await RateLimitCache.checkRateLimit(
      'payment:global',
      PAYMENT_RATE_LIMITS.GLOBAL.maxAttempts,
      PAYMENT_RATE_LIMITS.GLOBAL.windowSeconds,
    );

    if (!globalLimit.allowed) {
      return {
        allowed: false,
        reason: 'system_limit_exceeded',
        message:
          'System is currently experiencing high payment volume. Please try again in a moment.',
        resetTime: globalLimit.resetTime,
        remaining: globalLimit.remaining,
        limit: `${PAYMENT_RATE_LIMITS.GLOBAL.maxAttempts} ${PAYMENT_RATE_LIMITS.GLOBAL.description}`,
      };
    }

    // All limits passed
    return {
      allowed: true,
      limits: {
        user: {
          remaining: userLimit.remaining,
          resetTime: userLimit.resetTime,
          totalHits: userLimit.totalHits,
        },
        userDaily: {
          remaining: userDailyLimit.remaining,
          resetTime: userDailyLimit.resetTime,
          totalHits: userDailyLimit.totalHits,
        },
        ip: {
          remaining: ipLimit.remaining,
          resetTime: ipLimit.resetTime,
          totalHits: ipLimit.totalHits,
        },
        global: {
          remaining: globalLimit.remaining,
          resetTime: globalLimit.resetTime,
          totalHits: globalLimit.totalHits,
        },
      },
    };
  } catch (error) {
    console.error('Redis payment rate limiting error:', error);

    // For payment endpoints, we're more cautious - temporarily block on Redis errors
    console.warn('Payment rate limiting failed - applying temporary restriction');
    return {
      allowed: false,
      reason: 'rate_limiting_error',
      message: 'Payment processing is temporarily unavailable. Please try again in a few moments.',
      fallback: true,
    };
  }
}

/**
 * Record payment rate limit attempts across all layers
 */
async function recordPaymentRateLimitAttempts(userIdentifier: string, clientIP: string) {
  try {
    await Promise.all([
      RateLimitCache.recordAttempt(
        `payment:${userIdentifier}`, // Consistent with checkPaymentRateLimits
        PAYMENT_RATE_LIMITS.USER.windowSeconds,
      ),
      RateLimitCache.recordAttempt(
        `payment:daily:${userIdentifier}`, // Consistent with checkPaymentRateLimits
        PAYMENT_RATE_LIMITS.USER_DAILY.windowSeconds,
      ),
      RateLimitCache.recordAttempt(`payment:ip:${clientIP}`, PAYMENT_RATE_LIMITS.IP.windowSeconds),
      RateLimitCache.recordAttempt('payment:global', PAYMENT_RATE_LIMITS.GLOBAL.windowSeconds),
    ]);
  } catch (error) {
    console.error('Error recording payment rate limit attempts:', error);
    // Continue execution even if recording fails
  }
}

// Helper function to create shared metadata for checkout session and payment intent
// Note: sessionId is intentionally NOT included in metadata as it's always available
// in webhook events via event.data.object.id and following Stripe best practices
function createSharedMetadata({
  eventId,
  expertClerkUserId,
  guestEmail,
  guestName,
  startTime,
  duration,
  price,
  platformFee,
  expertAmount,
  expertStripeAccountId,
  expertCountry,
  paymentAgingDays,
  requiredPayoutDelay,
  scheduledTransferTime,
  appointmentEndTime,
  requiresApproval,
  meetingData,
}: {
  eventId: string;
  expertClerkUserId: string;
  guestEmail: string;
  guestName: string;
  startTime: string;
  duration: number;
  price: number;
  platformFee: number;
  expertAmount: number;
  expertStripeAccountId: string;
  expertCountry: string;
  paymentAgingDays: number;
  requiredPayoutDelay: number;
  scheduledTransferTime: Date;
  appointmentEndTime: Date;
  requiresApproval: boolean;
  meetingData: {
    timezone?: string;
    locale?: string;
    guestEmail: string;
    guestName: string;
    guestPhone?: string;
    startTime: string;
  };
}) {
  return {
    meeting: JSON.stringify({
      id: eventId,
      expert: expertClerkUserId,
      guest: guestEmail,
      guestName: guestName,
      guestPhone: meetingData.guestPhone || '',
      start: startTime,
      dur: duration,
      timezone: meetingData.timezone || 'UTC',
      locale: meetingData.locale || 'en',
    }),
    payment: JSON.stringify({
      amount: price.toString(),
      fee: platformFee.toString(),
      expert: expertAmount.toString(),
      feeBasis: STRIPE_CONFIG.MARKETPLACE_SPLIT.FEE_BASIS,
    }),
    transfer: JSON.stringify({
      status: PAYMENT_TRANSFER_STATUS_PENDING,
      account: expertStripeAccountId,
      country: expertCountry || 'Unknown',
      delay: {
        aging: paymentAgingDays,
        required: requiredPayoutDelay,
      },
      scheduled: scheduledTransferTime.toISOString(),
      appointmentEnd: appointmentEndTime.toISOString(), // 🆕 Added for late payment validation
    }),
    approval: requiresApproval.toString(),
  };
}

/** Keeps a guest's slot hold while unlinking it from a closed checkout. */
async function detachReservationFromOldSession(reservationId: string) {
  await db
    .update(SlotReservationTable)
    .set({
      stripeSessionId: null,
      stripePaymentIntentId: null,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    })
    .where(eq(SlotReservationTable.id, reservationId));
}

/** Escapes characters Stripe's custom_text Markdown would interpret. */
function escapeStripeMarkdown(value: string): string {
  return value.replace(/[\\`*_{}[\]()#+\-.!|<>~]/g, (char) => `\\${char}`);
}

/** Formats the session start in the guest's timezone, falling back to UTC. */
function formatSessionDate(start: string | Date, locale: string, timeZone?: string): string {
  const options: Intl.DateTimeFormatOptions = {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  };
  const date = new Date(start);
  try {
    return date.toLocaleString(locale, { ...options, timeZone: timeZone || 'UTC' });
  } catch {
    // Unknown timezone (RangeError) or locale: never block the checkout on it.
    return date.toLocaleString('en', { ...options, timeZone: 'UTC' });
  }
}

export async function POST(request: NextRequest) {
  console.log('Starting payment intent creation process');

  let eventId = '';
  let meetingData:
    | {
        timezone?: string;
        locale?: string;
        guestEmail: string;
        guestName: string;
        startTime: string;
        guestNotes?: string;
        duration?: number;
        date?: string;
        startTimeFormatted?: string;
      }
    | undefined;

  // Tracks the FormCache key once set so every early-return path can clear it.
  // Without this, a 4xx response leaves the key in `processing` state for the
  // full TTL, blocking all retries from the same (eventId, guestEmail, startTime).
  let formCacheKey: string | null = null;

  const clearFormCache = async () => {
    if (!formCacheKey) return;
    try {
      await FormCache.delete(formCacheKey);
    } catch (cacheError) {
      console.error('Failed to clear FormCache on early return:', cacheError);
    }
  };

  const errorResponse = async (body: unknown, status: number, init?: ResponseInit) => {
    await clearFormCache();
    return NextResponse.json(body, { status, ...init });
  };

  const slotErrorResponse = async (body: unknown, status: number) => {
    if (formCacheKey) {
      try {
        await FormCache.set(
          formCacheKey,
          {
            eventId,
            guestEmail: meetingData?.guestEmail || '',
            startTime: meetingData?.startTime || '',
            status: 'failed',
            timestamp: Date.now(),
          },
          SLOT_ERROR_COOLDOWN_SECONDS,
        );
      } catch (cacheError) {
        console.error('Failed to mark FormCache as failed for slot error:', cacheError);
      }
      formCacheKey = null;
    }
    return NextResponse.json(body, { status });
  };

  try {
    const body = await request.json();
    const parsed = checkoutRequestSchema.safeParse(body);

    if (!parsed.success) {
      console.warn('Request validation failed:', parsed.error.flatten().fieldErrors);
      return await errorResponse(
        {
          error: 'Invalid request',
          code: 'VALIDATION_ERROR',
          details: parsed.error.flatten().fieldErrors,
        },
        400,
      );
    }

    const {
      eventId: extractedEventId,
      clerkUserId,
      price: clientProvidedPrice,
      meetingData: extractedMeetingData,
      username,
      inviteToken,
    } = parsed.data;

    // Approval is always server-controlled, never accepted from the client
    const requiresApproval = false;

    eventId = extractedEventId;
    meetingData = extractedMeetingData;

    // From this point meetingData is guaranteed non-undefined (Zod validated)
    const validatedMeetingData = meetingData;

    // **RATE LIMITING: Apply payment-specific rate limits using guest email instead of userId**
    const forwarded = request.headers.get('x-forwarded-for');
    const clientIP =
      forwarded?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || 'unknown';

    // Use guest email as identifier for rate limiting since guests aren't authenticated
    const guestIdentifier = `guest:${meetingData.guestEmail}`;
    const rateLimitResult = await checkPaymentRateLimits(guestIdentifier, clientIP);

    if (!rateLimitResult.allowed) {
      console.log(
        `Payment rate limit exceeded for guest ${meetingData.guestEmail} (IP: ${clientIP}):`,
        {
          reason: rateLimitResult.reason,
          limit: rateLimitResult.limit,
          resetTime: rateLimitResult.resetTime,
        },
      );

      return await errorResponse(
        {
          error: rateLimitResult.message,
          details: {
            reason: rateLimitResult.reason,
            resetTime: rateLimitResult.resetTime,
            limit: rateLimitResult.limit,
          },
        },
        429,
        {
          headers: {
            'X-RateLimit-Limit': rateLimitResult.limit || 'Payment rate limit exceeded',
            'X-RateLimit-Remaining': rateLimitResult.remaining?.toString() || '0',
            'X-RateLimit-Reset': rateLimitResult.resetTime?.toString() || '0',
            'Retry-After': rateLimitResult.resetTime
              ? Math.ceil((rateLimitResult.resetTime - Date.now()) / 1000).toString()
              : '60',
          },
        },
      );
    }

    const idempotencyKey = request.headers.get('Idempotency-Key')?.trim();

    if (!idempotencyKey) {
      return await errorResponse({ error: 'Missing Idempotency-Key header' }, 400);
    }

    // **FORM CACHE: Additional duplicate prevention for form submissions**
    // Uses the module-level FORM_PROCESSING_TTL_SECONDS as a transient lock;
    // see the constant's JSDoc for the rationale on the short TTL.
    if (meetingData?.guestEmail && meetingData?.startTime) {
      const candidateKey = FormCache.generateKey(
        eventId,
        meetingData.guestEmail,
        meetingData.startTime,
      );

      // Atomic SET-NX acquire: replaces the previous isProcessing()-then-set()
      // pattern, which had a TOCTOU race window where two concurrent requests
      // could both observe an empty cache and both proceed. tryAcquireProcessing
      // returns true only for the single caller that actually created the key.
      // Do NOT assign formCacheKey before the call — if acquisition fails, the
      // entry belongs to another in-flight request and we must not clear it on 429.
      const acquired = await FormCache.tryAcquireProcessing(
        candidateKey,
        {
          eventId,
          guestEmail: meetingData.guestEmail,
          startTime: meetingData.startTime,
          timestamp: Date.now(),
        },
        FORM_PROCESSING_TTL_SECONDS,
      );

      if (!acquired) {
        console.log('🚫 Form submission already in progress (FormCache) - blocking duplicate');
        return NextResponse.json({ error: 'Request already in progress' }, { status: 429 });
      }

      // This request now owns the cache entry — record the key so any subsequent
      // early-return (4xx) or the catch block can clear it via errorResponse().
      formCacheKey = candidateKey;

      console.log('📝 Marked form submission as processing in FormCache:', formCacheKey);
    }

    // Record rate limit attempt in the background (non-blocking)
    after(async () => {
      await recordPaymentRateLimitAttempts(guestIdentifier, clientIP);
    });

    // Extract locale for translations
    const locale = meetingData.locale || 'en';

    // Construct URLs for legal pages
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://eleva.care';
    const paymentPoliciesUrl = `${baseUrl}/${locale}/legal/payment-policies`;
    const termsUrl = `${baseUrl}/${locale}/legal/terms-of-service`;

    // Parallel fetch: translations + event details (independent operations)
    console.log('Querying event details:', { eventId });
    const [t, event] = await Promise.all([
      getTranslations({ locale, namespace: 'Payments.checkout' }),
      db.query.EventTable.findFirst({
        where: eq(EventTable.id, eventId),
        with: {
          user: {
            columns: {
              stripeConnectAccountId: true,
              stripeConnectChargesEnabled: true,
              firstName: true,
              lastName: true,
              country: true,
              imageUrl: true,
            },
          },
        },
      }),
    ]);

    console.log('Event query results:', {
      eventFound: !!event,
      hasUser: !!event?.user,
      hasConnectAccount: !!event?.user?.stripeConnectAccountId,
    });

    if (!event?.user?.stripeConnectAccountId) {
      console.error('Expert Connect account not found:', {
        eventId,
        clerkUserId: event?.clerkUserId,
      });
      throw new Error("Expert's Connect account not found");
    }

    if (!event.user.stripeConnectChargesEnabled) {
      console.warn('Expert Connect account cannot accept charges:', {
        eventId,
        connectAccountId: event.user.stripeConnectAccountId,
      });
      return await errorResponse(
        {
          error: 'This expert cannot accept payments at this time. Please try again later.',
          code: 'CONNECT_ACCOUNT_NOT_READY',
        },
        422,
      );
    }

    if (event.clerkUserId !== clerkUserId) {
      console.warn('Event ownership mismatch on checkout creation', {
        eventId,
        eventOwner: event.clerkUserId,
        requestOwner: clerkUserId,
      });
      return await errorResponse(
        {
          error: 'Event ownership mismatch',
          code: 'EVENT_OWNERSHIP_MISMATCH',
        },
        403,
      );
    }

    const authoritativePrice = event.price;
    if (authoritativePrice <= 0) {
      return await errorResponse(
        {
          error: 'This event is not configured for paid checkout',
          code: 'EVENT_NOT_PAYABLE',
        },
        400,
      );
    }

    if (
      typeof clientProvidedPrice !== 'number' ||
      !Number.isInteger(clientProvidedPrice) ||
      clientProvidedPrice <= 0
    ) {
      return await errorResponse(
        {
          error: 'Invalid price amount',
          code: 'INVALID_PRICE',
        },
        400,
      );
    }

    if (!isAuthoritativePriceMatch(clientProvidedPrice, authoritativePrice)) {
      console.warn('Client price mismatch detected', {
        eventId,
        clientProvidedPrice,
        authoritativePrice,
      });
      return await errorResponse(
        {
          error: 'Price mismatch. Please refresh and try again.',
          code: 'PRICE_MISMATCH',
        },
        409,
      );
    }

    // Never trust the browser's slot list: the slot must be bookable now
    // (schedule, minimum notice, calendar, blocked dates, booking window), or
    // free of real conflicts for a valid private booking link.
    const requestedStart = new Date(meetingData.startTime);
    if (Number.isNaN(requestedStart.getTime())) {
      return await errorResponse({ error: 'Invalid start time', code: 'VALIDATION_ERROR' }, 400);
    }

    // A valid private booking link for exactly this slot (schedule rules are
    // bypassed for it, here and in the late-payment check of the webhook).
    const inviteSlot = {
      eventId,
      clerkUserId: event.clerkUserId,
      startTime: requestedStart,
      guestEmail: meetingData.guestEmail,
    };
    if (isPrivateLinkForAnotherGuest(inviteToken, inviteSlot)) {
      return await errorResponse(
        {
          error:
            'This private booking link is reserved for the email address the expert invited. Please use that email.',
          code: 'INVITE_EMAIL_MISMATCH',
        },
        403,
      );
    }
    const isPrivateLinkBooking = isValidPrivateBookingInvite(inviteToken, {
      eventId,
      clerkUserId: event.clerkUserId,
      startTime: requestedStart,
      guestEmail: meetingData.guestEmail,
    });

    // If this exact slot is already booked or held, the reservation step
    // below gives the precise answer (already yours, taken, held, or reuse
    // your own reservation), so the full check only runs for a free slot.
    const [bookedSlot, heldSlot] = await Promise.all([
      db.query.MeetingTable.findFirst({
        where: and(
          eq(MeetingTable.eventId, eventId),
          eq(MeetingTable.startTime, requestedStart),
          meetingHoldsSlot,
        ),
        columns: { id: true },
      }),
      db.query.SlotReservationTable.findFirst({
        where: and(
          eq(SlotReservationTable.eventId, eventId),
          eq(SlotReservationTable.startTime, requestedStart),
          gt(SlotReservationTable.expiresAt, new Date()),
        ),
        columns: { id: true },
      }),
    ]);

    if (!bookedSlot && !heldSlot) {
      const slotCheck = await validateBookingSlot({
        event,
        startTime: requestedStart,
        guestEmail: meetingData.guestEmail,
        hasValidInvite: isPrivateLinkBooking,
      });
      if (!slotCheck.valid) {
        console.warn('Refused checkout for an unavailable slot', {
          eventId,
          startTime: meetingData.startTime,
          reason: slotCheck.reason,
        });
        if (slotCheck.reason === 'availability_unavailable') {
          return await errorResponse(
            {
              error:
                "We couldn't check the expert's availability right now. Please try again in a moment.",
              code: 'AVAILABILITY_UNAVAILABLE',
            },
            503,
          );
        }
        return await slotErrorResponse(
          {
            error: 'This time is no longer available. Please pick another slot.',
            code: 'INVALID_TIME_SLOT',
          },
          409,
        );
      }
    }

    const price = authoritativePrice;
    const expertStripeAccountId = event.user.stripeConnectAccountId;

    const checkoutCurrency = event.currency || STRIPE_CONFIG.CURRENCY;

    // Prepare meeting metadata
    const meetingMetadata = {
      eventId,
      expertId: event.clerkUserId,
      expertName: `${event.user.firstName || ''} ${event.user.lastName || ''}`.trim() || 'Expert',
      guestName: meetingData.guestName,
      guestEmail: meetingData.guestEmail,
      start: meetingData.startTime,
      duration: event.durationInMinutes,
      tz: meetingData.timezone,
      price,
      loc: meetingData.locale || 'en',
      locale: meetingData.locale || 'en',
    };

    // Store guest notes separately in the database if needed
    // We don't include them in Stripe metadata to avoid size limits
    // The notes will be available through the meeting record

    console.log('Prepared meeting metadata for Stripe:', meetingMetadata);

    const appointmentStartTime = new Date(meetingData.startTime);
    const appointmentEndTime = new Date(
      appointmentStartTime.getTime() + event.durationInMinutes * 60 * 1000,
    );
    const reservationExpiry = new Date(Date.now() + 10 * 60 * 1000); // 10 min reservation window

    // Fetch Stripe customer in parallel with slot reservation (independent)
    console.log('Attempting to get/create Stripe customer with name:', meetingData.guestName);
    const customerIdPromise = getOrCreateStripeCustomer(
      undefined,
      meetingData.guestEmail,
      meetingData.guestName,
    );

    // Atomic slot reservation: use a transaction to prevent two guests from
    // both obtaining checkout sessions for the same time slot (TOCTOU fix).
    const slotResult = await db.transaction(async (tx) => {
      // 1. Clean up expired reservations for this slot
      await tx
        .delete(SlotReservationTable)
        .where(
          and(
            eq(SlotReservationTable.eventId, eventId),
            eq(SlotReservationTable.startTime, appointmentStartTime),
            lt(SlotReservationTable.expiresAt, new Date()),
          ),
        );

      // 2. Check for a booking that holds the slot: paid, or an open
      // Multibanco voucher (pending) that may still be paid.
      const conflictingMeeting = await tx.query.MeetingTable.findFirst({
        where: and(
          eq(MeetingTable.eventId, eventId),
          eq(MeetingTable.startTime, appointmentStartTime),
          meetingHoldsSlot,
        ),
      });

      if (conflictingMeeting) {
        // Distinguish the case where the SAME guest already booked this slot:
        // telling them "booked by another user" is misleading and drives
        // retries that hit the FormCache 429 lockout before Fix A landed, and
        // still leads to a confusing UX afterwards. Normalize emails to avoid
        // a false negative on casing differences (Stripe stores lowercased).
        const normalizedConflictEmail = conflictingMeeting.guestEmail?.toLowerCase().trim();
        const normalizedRequestEmail = validatedMeetingData.guestEmail?.toLowerCase().trim();

        if (
          normalizedConflictEmail &&
          normalizedRequestEmail &&
          normalizedConflictEmail === normalizedRequestEmail
        ) {
          // Their own unpaid voucher: a second checkout could charge twice.
          if (
            conflictingMeeting.stripeSessionId &&
            conflictingMeeting.stripePaymentStatus &&
            PENDING_PAYMENT_STATUSES.includes(conflictingMeeting.stripePaymentStatus)
          ) {
            return { type: 'PAYMENT_PENDING' as const, conflictingMeeting };
          }
          return { type: 'ALREADY_BOOKED_BY_YOU' as const, conflictingMeeting };
        }

        return { type: 'SLOT_ALREADY_BOOKED' as const, conflictingMeeting };
      }

      // 3. Check for active reservations by ANY guest for this slot
      const activeReservation = await tx.query.SlotReservationTable.findFirst({
        where: and(
          eq(SlotReservationTable.eventId, eventId),
          eq(SlotReservationTable.startTime, appointmentStartTime),
          gt(SlotReservationTable.expiresAt, new Date()),
        ),
      });

      if (activeReservation) {
        // Normalize emails to mirror the conflict-check above: a casing or
        // whitespace difference between the stored reservation and the new
        // request would otherwise cause a false-negative match and route the
        // same guest into the SLOT_TEMPORARILY_RESERVED branch (a confusing
        // 409 against their own in-flight reservation).
        const normalizedActiveEmail = activeReservation.guestEmail?.toLowerCase().trim();
        const normalizedRequestEmail = validatedMeetingData.guestEmail?.toLowerCase().trim();

        if (
          normalizedActiveEmail &&
          normalizedRequestEmail &&
          normalizedActiveEmail === normalizedRequestEmail
        ) {
          return { type: 'REUSE_RESERVATION' as const, reservation: activeReservation };
        }
        // Different guest -- slot is held
        return { type: 'SLOT_TEMPORARILY_RESERVED' as const, reservation: activeReservation };
      }

      // 3b. Another guest's hold that overlaps this time, for any of the
      // expert's events (e.g. an unpaid 10:00-11:00 voucher blocks 10:30).
      // The unique index only covers the exact (event, start) pair.
      const overlappingReservation = await tx.query.SlotReservationTable.findFirst({
        where: and(
          eq(SlotReservationTable.clerkUserId, event.clerkUserId),
          gt(SlotReservationTable.expiresAt, new Date()),
          lt(SlotReservationTable.startTime, appointmentEndTime),
          gt(SlotReservationTable.endTime, appointmentStartTime),
          sql`lower(trim(${SlotReservationTable.guestEmail})) <> ${validatedMeetingData.guestEmail.toLowerCase().trim()}`,
        ),
      });
      if (overlappingReservation) {
        return {
          type: 'SLOT_TEMPORARILY_RESERVED' as const,
          reservation: overlappingReservation,
        };
      }

      // 4. No conflicts -- atomically insert a reservation within the transaction.
      // The DB unique on (eventId, startTime) is the final safety net: if a concurrent
      // transaction also inserts for this slot, only one succeeds.
      try {
        const [newReservation] = await tx
          .insert(SlotReservationTable)
          .values({
            eventId,
            clerkUserId,
            guestEmail: validatedMeetingData.guestEmail,
            // The client's language, for the voucher reminder/expiry emails.
            locale: toBookingLocale(validatedMeetingData.locale),
            startTime: appointmentStartTime,
            endTime: appointmentEndTime,
            expiresAt: reservationExpiry,
          })
          .returning();

        return { type: 'RESERVED' as const, reservation: newReservation };
      } catch (insertError) {
        if (insertError instanceof Error && insertError.message.includes('duplicate key')) {
          return { type: 'SLOT_TEMPORARILY_RESERVED' as const, reservation: null };
        }
        throw insertError;
      }
    });

    // Handle slot result before proceeding to Stripe.
    // Slot errors use slotErrorResponse which keeps a short-lived 'failed'
    // entry in FormCache (SLOT_ERROR_COOLDOWN_SECONDS) instead of deleting it,
    // preventing the client prefetch loop from immediately re-acquiring the
    // lock and hammering the server.
    if (slotResult.type === 'ALREADY_BOOKED_BY_YOU') {
      console.warn('Guest attempting to re-book their own confirmed slot:', {
        eventId,
        startTime: appointmentStartTime,
        requestingUser: meetingData.guestEmail,
        existingMeetingId: slotResult.conflictingMeeting.id,
      });
      return await slotErrorResponse(
        {
          error:
            'You already have a confirmed booking for this time. Check your email for the meeting details, or choose a different time.',
          code: 'ALREADY_BOOKED_BY_YOU',
        },
        409,
      );
    }

    if (slotResult.type === 'PAYMENT_PENDING') {
      return await slotErrorResponse(
        {
          error:
            'You already have a Multibanco reference for this time. Pay it with the details we emailed you, or choose a different time.',
          code: 'PAYMENT_PENDING',
        },
        409,
      );
    }

    if (slotResult.type === 'SLOT_ALREADY_BOOKED') {
      console.error('Time slot already booked with confirmed payment:', {
        eventId,
        startTime: appointmentStartTime,
        requestingUser: meetingData.guestEmail,
      });
      return await slotErrorResponse(
        {
          error: 'This time slot has been booked by another user. Please choose a different time.',
          code: 'SLOT_ALREADY_BOOKED',
        },
        409,
      );
    }

    if (slotResult.type === 'SLOT_TEMPORARILY_RESERVED') {
      console.warn('Slot already reserved by another user:', {
        requestingUser: meetingData.guestEmail,
        reservedBy: slotResult.reservation?.guestEmail ?? '(concurrent insert)',
        expiresAt: slotResult.reservation?.expiresAt ?? '(unknown)',
      });
      return await slotErrorResponse(
        {
          error:
            'This time slot is temporarily reserved by another user. Please choose a different time or try again later.',
          code: 'SLOT_TEMPORARILY_RESERVED',
        },
        409,
      );
    }

    // For REUSE_RESERVATION, check if the existing Stripe session is still valid
    if (slotResult.type === 'REUSE_RESERVATION' && slotResult.reservation.stripeSessionId) {
      try {
        const existingSession = await stripe.checkout.sessions.retrieve(
          slotResult.reservation.stripeSessionId,
        );

        if (existingSession.status === 'open' && existingSession.payment_status === 'unpaid') {
          console.log('Reusing existing valid session:', existingSession.id);
          // Release the FormCache lock before returning. Without this, the
          // 'processing' entry stays alive for the full FORM_PROCESSING_TTL
          // and any retry from the same (eventId, guestEmail, startTime)
          // would 429 for ~30s even though we already handed back a valid
          // checkout URL. Mirrors the cleanup on the main success path.
          if (formCacheKey) {
            await FormCache.markCompleted(formCacheKey);
            console.log(
              '✅ Marked form submission as completed in FormCache (reused session):',
              formCacheKey,
            );
          }
          await clearFormCache();
          return NextResponse.json({ url: existingSession.url, sessionId: existingSession.id });
        }

        // The guest already finished this checkout: paid, or chose Multibanco
        // and has a voucher to pay. A new checkout could charge them twice.
        if (existingSession.status === 'complete') {
          const pending = existingSession.payment_status === 'unpaid';
          return await slotErrorResponse(
            {
              error: pending
                ? 'You already have a Multibanco reference for this time. Pay it with the details we emailed you, or choose a different time.'
                : 'You already have a confirmed booking for this time. Check your email for the meeting details, or choose a different time.',
              code: pending ? 'PAYMENT_PENDING' : 'ALREADY_BOOKED_BY_YOU',
            },
            409,
          );
        }

        // Session expired/completed: keep holding the slot for this guest and
        // detach the old session; the new session created below is linked to
        // this same reservation (and extends it to its own expiry).
        // Do NOT clear the FormCache here -- we keep the lock for the rest of
        // this request, which proceeds to create a fresh Stripe session below.
        await detachReservationFromOldSession(slotResult.reservation.id);
      } catch (sessionError) {
        console.error('Could not check the guest’s previous checkout:', sessionError);
        await detachReservationFromOldSession(slotResult.reservation.id);
      }
    }

    const customerId = await customerIdPromise;
    console.log('Customer retrieved/created:', { customerId });

    // Calculate application fee
    const applicationFeeAmount = calculateApplicationFee(price);
    const expertAmount = price - applicationFeeAmount;
    console.log('Calculated application fee:', {
      originalPrice: price,
      feeAmount: applicationFeeAmount,
      expertAmount: expertAmount,
      feePercentage: STRIPE_CONFIG.PLATFORM_FEE_PERCENTAGE,
    });

    // Get the expert's country code for country-specific payout delay
    const expertCountry = event.user.country || DEFAULT_COUNTRY;
    const requiredPayoutDelay = getMinimumPayoutDelay(expertCountry);

    // Calculate transfer schedule
    const sessionStartTime = new Date(meetingData.startTime);
    // The event's own duration (never the browser's value or a default).
    const sessionDurationMs = event.durationInMinutes * 60 * 1000;

    // Calculate appointment end time for transfer scheduling
    const transferAppointmentEndTime = new Date(sessionStartTime.getTime() + sessionDurationMs);

    // Calculate how many days between payment (now) and session
    const currentDate = new Date();
    const paymentAgingDays = Math.max(
      0,
      Math.floor((sessionStartTime.getTime() - currentDate.getTime()) / (24 * 60 * 60 * 1000)),
    );

    // 🆕 CRITICAL FIX: Transfer must ALWAYS be at least 24h after appointment ends
    // This is a customer complaint window requirement (like Airbnb's first-night hold)
    // Separate from the 7-day payment aging requirement
    const minimumTransferDate = new Date(
      transferAppointmentEndTime.getTime() + 24 * 60 * 60 * 1000,
    );

    // Calculate earliest possible transfer date based on payment aging
    // For immediate payments (Credit Card), this is 7 days from now
    // For delayed payments (Multibanco), this is 7 days from when payment actually succeeds
    const paymentAgeBasedTransferDate = new Date(
      currentDate.getTime() + requiredPayoutDelay * 24 * 60 * 60 * 1000,
    );

    // Use the LATER of the two dates to ensure BOTH conditions are met:
    // 1. Payment must be aged enough (7 days from payment date)
    // 2. Appointment must have ended + 24h complaint window
    const earliestAllowedTransferDate = new Date(
      Math.max(minimumTransferDate.getTime(), paymentAgeBasedTransferDate.getTime()),
    );

    // Schedule on the next 4 AM CRON slot that is still >= earliestAllowedTransferDate
    const transferDate = new Date(earliestAllowedTransferDate);
    transferDate.setHours(4, 0, 0, 0);
    if (transferDate.getTime() < earliestAllowedTransferDate.getTime()) {
      transferDate.setDate(transferDate.getDate() + 1);
    }

    console.log('📅 Scheduled transfer with dual-requirement compliance:', {
      currentDate: currentDate.toISOString(),
      sessionStartTime: sessionStartTime.toISOString(),
      appointmentEndTime: transferAppointmentEndTime.toISOString(),
      expertCountry,
      requiredPayoutDelay,
      paymentAgingDays,
      minimumTransferDate: minimumTransferDate.toISOString(),
      paymentAgeBasedTransferDate: paymentAgeBasedTransferDate.toISOString(),
      earliestAllowedTransferDate: earliestAllowedTransferDate.toISOString(),
      transferDate: transferDate.toISOString(),
      daysFromPayment: Math.floor(
        (transferDate.getTime() - currentDate.getTime()) / (24 * 60 * 60 * 1000),
      ),
      hoursAfterAppointmentEnd: Math.floor(
        (transferDate.getTime() - transferAppointmentEndTime.getTime()) / (60 * 60 * 1000),
      ),
    });

    // Calculate payment expiration and determine payment methods based on timing
    const meetingDate = new Date(meetingData.startTime);
    const currentTime = new Date();
    const hoursUntilMeeting = (meetingDate.getTime() - currentTime.getTime()) / (1000 * 60 * 60);
    const daysUntilMeeting = hoursUntilMeeting / 24;

    /*
     * EXPIRATION LOGIC:
     * - <= 8 days: 1 hour checkout expiry (short-notice booking)
     * - > 8 days: 24 hour checkout expiry (advance booking, Multibanco voucher has 7-day life)
     * - Slot Reservation: Created by webhook, expires in 7 days (our business logic)
     *
     * Payment methods are determined automatically by Stripe based on Dashboard settings,
     * currency (EUR), customer location, and device. No manual payment_method_types needed.
     */
    const checkoutExpiresAt =
      daysUntilMeeting <= 8
        ? new Date(currentTime.getTime() + 60 * 60 * 1000) // 1 hour
        : new Date(currentTime.getTime() + 24 * 60 * 60 * 1000); // 24 hours

    console.log(
      `${daysUntilMeeting <= 8 ? '⚡ Immediate' : '🕒 Advance'} booking: Meeting in ${daysUntilMeeting.toFixed(1)} days, checkout expires in ${daysUntilMeeting <= 8 ? '1h' : '24h'}`,
    );

    // Calculate fees
    const platformFee = applicationFeeAmount;
    const scheduledTransferTime = transferDate;

    // Create metadata object once to avoid duplication
    const sharedMetadata = createSharedMetadata({
      eventId,
      expertClerkUserId: event.clerkUserId,
      guestEmail: meetingData.guestEmail,
      guestName: meetingData.guestName,
      startTime: meetingData.startTime,
      duration: event.durationInMinutes,
      price,
      platformFee,
      expertAmount,
      expertStripeAccountId,
      expertCountry,
      paymentAgingDays,
      requiredPayoutDelay,
      scheduledTransferTime,
      appointmentEndTime: transferAppointmentEndTime,
      requiresApproval,
      meetingData,
    });
    // Notes get their own metadata keys (Stripe's 500-character limit).
    const bookingMetadata = {
      ...sharedMetadata,
      ...guestNotesToMetadata(meetingData.guestNotes),
    };

    // Session details shown on the Stripe page (the event's product carries
    // only the event name, in the original language: pack coupons are tied
    // to that product). Event name in the checkout's language; formatted in
    // the guest's timezone when it is a valid IANA zone, otherwise in UTC;
    // names are Markdown-escaped because Stripe renders this message as Markdown.
    const sessionSummary = t('sessionSummary', {
      eventName: escapeStripeMarkdown(await localizeEventName(event, locale)),
      expertName: escapeStripeMarkdown(meetingMetadata.expertName),
      duration: event.durationInMinutes,
      date: formatSessionDate(meetingMetadata.start, meetingMetadata.loc, meetingData.timezone),
    });

    // Booking checkouts reference the event's Stripe product so session-pack
    // codes (coupons limited to that product) only work for the event they
    // were bought for. No silent fallback: if the product can't be ensured
    // the checkout fails and the guest can retry, instead of quietly
    // rejecting a valid pack code on the Stripe page.
    const eventProductId = await ensureEventStripeProduct(event);

    const session = await stripe.checkout.sessions.create(
      {
        line_items: [
          {
            price_data: {
              currency: checkoutCurrency,
              product: eventProductId,
              unit_amount: price,
            },
            quantity: 1,
          },
        ],
        custom_fields: [
          {
            key: 'nif',
            label: { type: 'custom', custom: t('nifLabel') },
            // Text, not numeric: foreign tax IDs contain letters (e.g. ES B12345678).
            type: 'text',
            optional: true,
            text: { minimum_length: 5, maximum_length: 20 },
          },
        ],
        mode: 'payment',
        success_url: `${baseUrl}/${locale}/${username}/${event.slug}/success?session_id={CHECKOUT_SESSION_ID}`,
        // Back to the details step of the same slot, which releases the hold.
        cancel_url: `${baseUrl}/${locale}/${username}/${event.slug}?${new URLSearchParams({
          s: '2',
          d: formatInTimeZone(appointmentStartTime, meetingData.timezone || 'UTC', 'yyyy-MM-dd'),
          t: appointmentStartTime.toISOString(),
          ...(meetingData.timezone ? { tz: meetingData.timezone } : {}),
          ...(inviteToken ? { invite: inviteToken } : {}),
          checkout: 'canceled',
        }).toString()}`,
        // `customer_creation` is mutually exclusive with `customer`. We always
        // resolve a Stripe customer above via getOrCreateStripeCustomer, so
        // omit `customer_creation` entirely.
        customer: customerId,
        // Use the meeting id we'd write to MeetingTable as the
        // checkout-session-level idempotent reference. This gives webhooks a
        // path to correlate without round-tripping to Stripe.
        client_reference_id:
          `evt_${eventId}_${meetingData.guestEmail}_${meetingData.startTime}`.slice(0, 200),
        expires_at: Math.floor(checkoutExpiresAt.getTime() / 1000),
        // Keep split deterministic: 85/15 is calculated on authoritative listing amount.
        allow_promotion_codes: STRIPE_CONFIG.MARKETPLACE_SPLIT.ALLOW_PROMOTION_CODES,
        // Healthcare-marketplace model: experts are licensed PT health
        // professionals (psicólogos, fisios, nutricionistas, etc.) whose
        // services are objectively VAT-exempt under Art. 9º CIVA. Stripe Tax
        // cannot represent that exemption, so we deliberately do NOT enable
        // `automatic_tax` or `invoice_creation` here — Stripe is the payment
        // facilitator only, and the expert issues the Art. 9 fiscal invoice
        // externally (Vendus / Moloni / Faturamais / AT portal) after
        // payment_intent.succeeded.
        //
        // We still set `on_behalf_of` (see payment_intent_data below) so the
        // settlement merchant, statement descriptor, and dispute risk attach
        // to the expert's Connect account. The patient's NIF for that fiscal
        // invoice is collected via the `nif` custom field above.
        billing_address_collection: 'auto',
        consent_collection: {
          terms_of_service: 'required',
        },
        custom_text: {
          submit: {
            message:
              daysUntilMeeting > 8
                ? `${sessionSummary}\n\n${t('multibancoNotice', { paymentPoliciesUrl })}`
                : sessionSummary,
          },
          terms_of_service_acceptance: {
            message: t('termsOfService', { termsUrl, paymentPoliciesUrl }),
          },
        },
        locale: toStripeCheckoutLocale(meetingData.locale),
        customer_update: {
          name: 'auto',
          address: 'auto',
        },
        submit_type: 'book',
        // Prefill customer information only if we don't have an existing customer
        ...(!customerId &&
          meetingData.guestName && {
            customer_email: meetingData.guestEmail,
            customer_name: meetingData.guestName,
          }),
        // ADD METADATA TO CHECKOUT SESSION (for webhook processing)
        // Carry the private booking token (if any) as a separate key so the
        // webhook can bypass schedule validation when creating the meeting.
        metadata: inviteToken
          ? {
              ...bookingMetadata,
              inviteToken,
              ...(isPrivateLinkBooking ? { privateLink: 'true' } : {}),
            }
          : bookingMetadata,
        payment_intent_data: {
          application_fee_amount: platformFee,
          // Settlement merchant is the expert: their statement descriptor is
          // shown on the customer's card statement, settlement currency follows
          // their Connect account, and refund/dispute responsibility flows
          // through their balance first. See docs:
          // https://stripe.com/docs/connect/destination-charges#settlement-merchant
          on_behalf_of: expertStripeAccountId,
          transfer_data: {
            destination: expertStripeAccountId,
          },
          // We patch metadata.session_id after creation (see below). Stripe
          // does not allow templating `{CHECKOUT_SESSION_ID}` inside metadata,
          // so we omit the empty placeholder here to save metadata budget and
          // avoid storing a misleading empty key.
          // `privateLink` tells the webhook's late-payment (Multibanco) check
          // to apply the same private-link rules as this booking did.
          metadata: isPrivateLinkBooking
            ? { ...bookingMetadata, privateLink: 'true' }
            : bookingMetadata,
        },
      },
      idempotencyKey ? { idempotencyKey } : undefined,
    );

    console.log('Checkout session created successfully:', {
      sessionId: session.id,
      url: session.url,
    });

    // **IMPORTANT: Update payment intent with session ID for webhook linking**
    if (session.payment_intent) {
      try {
        await stripe.paymentIntents.update(session.payment_intent.toString(), {
          metadata: {
            session_id: session.id,
          },
        });
        console.log('✅ Payment intent updated with session ID:', {
          paymentIntentId: session.payment_intent,
          sessionId: session.id,
        });
      } catch (updateError) {
        console.error('Failed to update payment intent with session ID:', updateError);
        // Continue execution - this is not critical for the immediate flow
      }
    }

    // Link the slot reservation to the Stripe session, and hold the slot for
    // as long as the guest can still pay on that session (+5 min), so nobody
    // else can pay for the same slot meanwhile.
    if (slotResult.type === 'RESERVED' || slotResult.type === 'REUSE_RESERVATION') {
      try {
        const sessionExpiresAt = session.expires_at
          ? new Date(session.expires_at * 1000)
          : checkoutExpiresAt;
        const holdUntil = new Date(sessionExpiresAt.getTime() + 5 * 60 * 1000);
        await db
          .update(SlotReservationTable)
          .set({
            stripeSessionId: session.id,
            stripePaymentIntentId: session.payment_intent?.toString() || null,
            ...(holdUntil > slotResult.reservation.expiresAt ? { expiresAt: holdUntil } : {}),
          })
          .where(eq(SlotReservationTable.id, slotResult.reservation.id));
      } catch (reservationUpdateError) {
        console.error('Failed to link reservation to session:', reservationUpdateError);
      }
    }

    // Mark form submission as completed before responding to avoid race conditions on retries
    if (formCacheKey) {
      await FormCache.markCompleted(formCacheKey);
      console.log('✅ Marked form submission as completed in FormCache:', formCacheKey);
    }

    return NextResponse.json({
      url: session.url,
      sessionId: session.id,
    });
  } catch (error) {
    console.error('Request processing failed:', {
      error:
        error instanceof Error
          ? {
              message: error.message,
              name: error.name,
              stack: error.stack,
            }
          : 'Unknown error',
      stripeError:
        error instanceof Stripe.errors.StripeError
          ? {
              type: error.type,
              code: error.code,
              decline_code: error.decline_code,
              param: error.param,
            }
          : undefined,
    });

    // Delete (not mark-failed) on exception so the cache key is fully released and
    // the user can retry immediately. `markFailed` would leave the entry in place
    // for the full TTL without blocking (since isProcessing() only blocks on
    // 'processing' / recently-completed), but deletion is cleaner and matches
    // the 4xx early-return behavior in errorResponse().
    await clearFormCache();

    if (error instanceof Stripe.errors.StripeError && error.type === 'StripeIdempotencyError') {
      return NextResponse.json(
        {
          error: 'Payment session expired. Please try again.',
          code: 'IDEMPOTENCY_MISMATCH',
        },
        { status: 409 },
      );
    }

    return NextResponse.json(
      {
        error: 'Failed to create checkout session',
        details: error instanceof Error ? error.message : 'Unknown error',
        code: error instanceof Stripe.errors.StripeError ? error.code : 'unknown',
      },
      { status: 500 },
    );
  }
}
