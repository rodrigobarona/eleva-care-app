import { calculateApplicationFee, STRIPE_CONFIG } from '@/config/stripe';
import { db } from '@/drizzle/db';
import { SessionPackTable } from '@/drizzle/schema';
import {
  getOrCreateStripeCustomer,
  stripe,
  toStripeCheckoutLocale,
} from '@/lib/integrations/stripe';
import { RateLimitCache } from '@/lib/redis/manager';
import {
  getExpertContentOptions,
  localizeNamed,
  packLineItemDescription,
} from '@/server/localized-content';
import { eq } from 'drizzle-orm';
import { getTranslations } from 'next-intl/server';
import { after, NextRequest, NextResponse } from 'next/server';

const RATE_LIMITS = {
  USER: { maxAttempts: 5, windowSeconds: 900 },
  IP: { maxAttempts: 20, windowSeconds: 900 },
  GLOBAL: { maxAttempts: 500, windowSeconds: 60 },
} as const;

async function checkRateLimits(userIdentifier: string, clientIP: string) {
  try {
    const userLimit = await RateLimitCache.checkRateLimit(
      `pack-checkout:${userIdentifier}`,
      RATE_LIMITS.USER.maxAttempts,
      RATE_LIMITS.USER.windowSeconds,
    );
    if (!userLimit.allowed) {
      return { allowed: false, message: 'Too many attempts. Please try again later.' };
    }

    const ipLimit = await RateLimitCache.checkRateLimit(
      `pack-checkout:ip:${clientIP}`,
      RATE_LIMITS.IP.maxAttempts,
      RATE_LIMITS.IP.windowSeconds,
    );
    if (!ipLimit.allowed) {
      return { allowed: false, message: 'Too many attempts from this location.' };
    }

    const globalLimit = await RateLimitCache.checkRateLimit(
      'pack-checkout:global',
      RATE_LIMITS.GLOBAL.maxAttempts,
      RATE_LIMITS.GLOBAL.windowSeconds,
    );
    if (!globalLimit.allowed) {
      return { allowed: false, message: 'System is busy. Please try again shortly.' };
    }

    return { allowed: true };
  } catch (error) {
    console.error('Rate limiting error:', error);
    return { allowed: false, message: 'Service temporarily unavailable.' };
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const rawPackId = body.packId;
    const rawEmail = body.buyerEmail;
    const rawName = body.buyerName;
    const rawPhone = body.buyerPhone;
    const rawLocale = body.locale;

    if (!rawPackId || !rawEmail) {
      return NextResponse.json(
        { error: 'Missing required fields: packId and buyerEmail' },
        { status: 400 },
      );
    }

    const buyerEmail = String(rawEmail).trim().toLowerCase();
    const buyerName = rawName ? String(rawName).trim() : '';
    const buyerPhone = rawPhone ? String(rawPhone).trim() : '';
    const packId = String(rawPackId).trim();
    const locale = ['en', 'pt', 'pt-BR', 'es', 'fr', 'de', 'it'].includes(rawLocale)
      ? rawLocale
      : 'en';

    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(packId)) {
      return NextResponse.json({ error: 'Invalid pack ID' }, { status: 400 });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(buyerEmail)) {
      return NextResponse.json({ error: 'Invalid email address' }, { status: 400 });
    }

    const forwarded = request.headers.get('x-forwarded-for');
    const clientIP =
      forwarded?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || 'unknown';

    const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() || null;

    if (!idempotencyKey) {
      return NextResponse.json({ error: 'Missing Idempotency-Key header' }, { status: 400 });
    }

    const rateLimitResult = await checkRateLimits(`guest:${buyerEmail}`, clientIP);
    if (!rateLimitResult.allowed) {
      return NextResponse.json({ error: rateLimitResult.message }, { status: 429 });
    }

    after(async () => {
      try {
        await Promise.all([
          RateLimitCache.recordAttempt(
            `pack-checkout:guest:${buyerEmail}`,
            RATE_LIMITS.USER.windowSeconds,
          ),
          RateLimitCache.recordAttempt(
            `pack-checkout:ip:${clientIP}`,
            RATE_LIMITS.IP.windowSeconds,
          ),
          RateLimitCache.recordAttempt('pack-checkout:global', RATE_LIMITS.GLOBAL.windowSeconds),
        ]);
      } catch (error) {
        console.error('Error recording rate limit attempts:', error);
      }
    });

    const pack = await db.query.SessionPackTable.findFirst({
      where: eq(SessionPackTable.id, packId),
      with: {
        event: {
          columns: {
            name: true,
            description: true,
            translations: true,
            slug: true,
            clerkUserId: true,
          },
        },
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
    });

    if (!pack || !pack.isActive) {
      return NextResponse.json({ error: 'Session pack not found or inactive' }, { status: 404 });
    }

    if (!pack.price || pack.price <= 0) {
      return NextResponse.json({ error: 'Pack has no valid price configured' }, { status: 400 });
    }

    if (!pack.user?.stripeConnectAccountId) {
      return NextResponse.json({ error: "Expert's payment account not found" }, { status: 400 });
    }

    if (!pack.user.stripeConnectChargesEnabled) {
      return NextResponse.json(
        {
          error: 'This expert cannot accept payments at this time. Please try again later.',
          code: 'CONNECT_ACCOUNT_NOT_READY',
        },
        { status: 422 },
      );
    }

    const expertStripeAccountId = pack.user.stripeConnectAccountId;
    const expertName =
      `${pack.user.firstName || ''} ${pack.user.lastName || ''}`.trim() || 'Expert';

    // What the buyer reads on the Stripe page, in their language. The
    // metadata snapshots below keep the original names (expert-facing records).
    const contentOptions = await getExpertContentOptions(pack.clerkUserId);
    const localizedPackName = localizeNamed(pack, locale, contentOptions).name;
    const localizedEventName = localizeNamed(pack.event, locale, contentOptions).name;

    const customerId = await getOrCreateStripeCustomer(undefined, buyerEmail, buyerName);

    if (!customerId) {
      return NextResponse.json({ error: 'Failed to create customer record' }, { status: 500 });
    }

    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://eleva.care';
    const applicationFeeAmount = calculateApplicationFee(pack.price);

    const [t] = await Promise.all([getTranslations({ locale, namespace: 'Payments.checkout' })]);

    const termsUrl = `${baseUrl}/${locale}/legal/terms-of-service`;
    const paymentPoliciesUrl = `${baseUrl}/${locale}/legal/payment-policies`;

    // Match the parity of the booking endpoint: explicit 24h expiry instead of
    // relying on the Stripe default. Pack checkout is always "advance" so 24h
    // is appropriate (a pack is not tied to a single appointment slot).
    const checkoutExpiresAt = Math.floor(Date.now() / 1000) + 24 * 60 * 60;

    const session = await stripe.checkout.sessions.create(
      {
        line_items: [
          {
            price_data: {
              currency: pack.currency || STRIPE_CONFIG.CURRENCY,
              product_data: {
                name: localizedPackName,
                description: packLineItemDescription(locale, {
                  sessionsCount: pack.sessionsCount,
                  eventName: localizedEventName,
                  expertName,
                }),
                tax_code: STRIPE_CONFIG.TAX.DEFAULT_TAX_CODE,
                ...(pack.user?.imageUrl?.startsWith('https://') && {
                  images: [
                    `${pack.user.imageUrl}${pack.user.imageUrl.includes('?') ? '&' : '?'}width=512&height=512&fit=crop`,
                  ],
                }),
              },
              unit_amount: pack.price,
              tax_behavior: STRIPE_CONFIG.TAX.DEFAULT_TAX_BEHAVIOR,
            },
            quantity: 1,
          },
        ],
        custom_fields: [
          {
            key: 'nif',
            label: { type: 'custom', custom: t('nifLabel') },
            type: 'numeric',
            optional: true,
            numeric: { minimum_length: 9, maximum_length: 9 },
          },
        ],
        mode: 'payment',
        // Stripe Checkout sessions auto-expire after 24h; we set this explicitly
        // so the value is observable in our logs and matches create-payment-intent.
        expires_at: checkoutExpiresAt,
        success_url: `${baseUrl}/${locale}/pack-purchase/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${baseUrl}/${locale}`,
        // `customer_creation` is not allowed when `customer` is set, and we always
        // resolve a customerId above via getOrCreateStripeCustomer, so we omit it.
        customer: customerId,
        // Keep split deterministic: 85/15 is calculated on authoritative listing amount.
        // Pack codes can't buy packs: their coupons only apply to the event's
        // product (applies_to), never to a pack product.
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
        consent_collection: { terms_of_service: 'required' },
        custom_text: {
          terms_of_service_acceptance: {
            message: t('termsOfService', { termsUrl, paymentPoliciesUrl }),
          },
        },
        locale: toStripeCheckoutLocale(locale),
        customer_update: { name: 'auto', address: 'auto' },
        metadata: {
          type: 'pack_purchase',
          packId: pack.id,
          eventId: pack.eventId,
          eventSlug: pack.event.slug,
          buyerEmail,
          buyerName: buyerName || '',
          buyerPhone: buyerPhone || '',
          sessionsCount: pack.sessionsCount.toString(),
          expertClerkUserId: pack.clerkUserId,
          expertName,
          packName: pack.name,
          eventName: pack.event.name,
          expirationDays: (pack.expirationDays || 180).toString(),
          locale,
        },
        payment_intent_data: {
          application_fee_amount: applicationFeeAmount,
          // Settlement merchant is the expert: their statement descriptor is
          // shown on the customer's card statement, settlement currency follows
          // their Connect account, and refund/dispute responsibility flows
          // through their balance first. See docs:
          // https://stripe.com/docs/connect/destination-charges#settlement-merchant
          on_behalf_of: expertStripeAccountId,
          transfer_data: {
            destination: expertStripeAccountId,
          },
          metadata: {
            type: 'pack_purchase',
            packId: pack.id,
            feeBasis: STRIPE_CONFIG.MARKETPLACE_SPLIT.FEE_BASIS,
          },
        },
      },
      idempotencyKey ? { idempotencyKey } : undefined,
    );

    return NextResponse.json({ url: session.url });
  } catch (error) {
    console.error('Pack checkout creation failed:', error);
    return NextResponse.json(
      {
        error: 'Failed to create checkout session',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    );
  }
}
