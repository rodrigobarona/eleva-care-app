import { ConfettiCelebration } from '@/components/shared/success/ConfettiCelebration';
import { ExpertPortraitCard } from '@/components/shared/success/ExpertPortraitCard';
import { StepList } from '@/components/shared/success/StepList';
import { SupportFooter } from '@/components/shared/success/SupportFooter';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { STRIPE_CONFIG } from '@/config/stripe';
import { db } from '@/drizzle/db';
import { getCachedUserById } from '@/lib/cache/clerk-cache';
import {
  CATEGORY_TRANSLATABLE_FIELDS,
  EVENT_TRANSLATABLE_FIELDS,
  localizeContent,
  PACK_TRANSLATABLE_FIELDS,
  PROFILE_TRANSLATABLE_FIELDS,
} from '@/lib/i18n/content';
import {
  CATEGORY_CONTENT_OPTIONS,
  contentLang,
  expertContentOptions,
} from '@/lib/i18n/public-content';
import { getIntlLocale } from '@/lib/i18n/utils';
import { canIssuePack } from '@/lib/payments/pack-issuance';
import { MY_PACKS_LINK_TTL_SECONDS, myPacksPath } from '@/lib/utils/server/my-packs-token';
import { Badge, CheckCircle, Gift, Mail, Package } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import Stripe from 'stripe';

interface PurchaseDetails {
  packName: string;
  eventName: string;
  sessionsCount: number;
  expertName: string;
  expertUsername?: string;
  expertClerkUserId?: string;
  eventSlug?: string;
  expiresAt?: Date;
  promotionCode?: string;
  /** The buyer's address, for the link to their packs. */
  buyerEmail?: string;
  expertImage?: string;
  expertHeadline?: string;
  expertCategory?: string;
  isTopExpert?: boolean;
  isVerified?: boolean;
  /** `lang` of texts shown in another language than the page. */
  langs?: { packName?: string; eventName?: string; headline?: string; category?: string };
}

type ExpertProfileRow = NonNullable<Awaited<ReturnType<typeof findExpertProfile>>>;

function findExpertProfile(clerkUserId: string) {
  return db.query.ProfileTable.findFirst({
    where: ({ clerkUserId: column }, { eq }) => eq(column, clerkUserId),
    with: { primaryCategory: true },
  });
}

/** The expert's headline and main category in the visitor's language. */
function localizeExpert(profile: ExpertProfileRow | undefined, locale: string) {
  if (!profile) return { headline: undefined, category: undefined, langs: {} };
  const options = expertContentOptions(profile);
  const category = profile.primaryCategory;
  return {
    headline:
      localizeContent(profile, PROFILE_TRANSLATABLE_FIELDS, locale, options).headline ?? undefined,
    category: category
      ? localizeContent(category, CATEGORY_TRANSLATABLE_FIELDS, locale, CATEGORY_CONTENT_OPTIONS)
          .name
      : undefined,
    langs: {
      headline: contentLang(profile.translations, 'headline', locale, options),
      category: category
        ? contentLang(category.translations, 'name', locale, CATEGORY_CONTENT_OPTIONS)
        : undefined,
    },
  };
}

/**
 * Pack and service names from the live rows, in the visitor's language. The
 * Stripe metadata only has an English snapshot from checkout time.
 */
async function getLocalizedPackNames(
  packId: string | undefined,
  profile: ExpertProfileRow | undefined,
  locale: string,
) {
  if (!packId) return null;
  const pack = await db.query.SessionPackTable.findFirst({
    where: ({ id }, { eq }) => eq(id, packId),
    with: { event: true },
  });
  if (!pack) return null;
  const options = expertContentOptions(profile);
  return {
    packName: localizeContent(pack, PACK_TRANSLATABLE_FIELDS, locale, options).name,
    eventName: localizeContent(pack.event, EVENT_TRANSLATABLE_FIELDS, locale, options).name,
    langs: {
      packName: contentLang(pack.translations, 'name', locale, options),
      eventName: contentLang(pack.event.translations, 'name', locale, options),
    },
  };
}

async function getDetailsFromDatabase(
  sessionId: string,
  locale: string,
): Promise<PurchaseDetails | null> {
  const purchase = await db.query.PackPurchaseTable.findFirst({
    where: ({ stripeSessionId }, { eq }) => eq(stripeSessionId, sessionId),
    with: {
      pack: {
        with: {
          event: true,
        },
      },
    },
  });

  if (!purchase) return null;

  const expertProfile = await findExpertProfile(purchase.pack.clerkUserId);

  const clerkUser = await getCachedUserById(purchase.pack.clerkUserId);
  const username = clerkUser?.username ?? undefined;

  const contentOptions = expertContentOptions(expertProfile);
  const expert = localizeExpert(expertProfile, locale);

  return {
    packName: localizeContent(purchase.pack, PACK_TRANSLATABLE_FIELDS, locale, contentOptions).name,
    eventName: localizeContent(
      purchase.pack.event,
      EVENT_TRANSLATABLE_FIELDS,
      locale,
      contentOptions,
    ).name,
    sessionsCount: purchase.maxRedemptions,
    expertName: expertProfile
      ? `${expertProfile.firstName} ${expertProfile.lastName}`
      : (clerkUser?.fullName ?? 'Expert'),
    expertUsername: username,
    expertClerkUserId: purchase.pack.clerkUserId,
    eventSlug: purchase.pack.event.slug,
    expiresAt: purchase.expiresAt ?? undefined,
    promotionCode: purchase.promotionCode,
    buyerEmail: purchase.buyerEmail,
    expertImage: expertProfile?.profilePicture ?? clerkUser?.imageUrl ?? undefined,
    expertHeadline: expert.headline,
    expertCategory: expert.category,
    isTopExpert: expertProfile?.isTopExpert ?? false,
    isVerified: expertProfile?.isVerified ?? false,
    langs: {
      packName: contentLang(purchase.pack.translations, 'name', locale, contentOptions),
      eventName: contentLang(purchase.pack.event.translations, 'name', locale, contentOptions),
      ...expert.langs,
    },
  };
}

/** The pack checkout session with its PaymentIntent, or null if unavailable. */
async function retrievePackCheckoutSession(
  sessionId: string,
): Promise<Stripe.Checkout.Session | null> {
  try {
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY ?? '', {
      apiVersion: STRIPE_CONFIG.API_VERSION as Stripe.LatestApiVersion,
    });
    const session = await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ['payment_intent'],
    });
    return session.metadata?.type === 'pack_purchase' ? session : null;
  } catch (error) {
    console.error('Failed to retrieve Stripe session for pack success page:', error);
    return null;
  }
}

type PackPaymentState = 'issued' | 'awaiting' | 'failed';

/** Whether the pack is paid, still waiting for a delayed payment, or failed. */
function getPackPaymentState(session: Stripe.Checkout.Session): PackPaymentState {
  if (canIssuePack(session.payment_status)) return 'issued';
  const paymentIntent = session.payment_intent;
  const piStatus = paymentIntent && typeof paymentIntent !== 'string' ? paymentIntent.status : null;
  // A delayed method (e.g. a Multibanco voucher) waits in requires_action /
  // processing; anything else means the payment failed or expired.
  return piStatus === 'requires_action' || piStatus === 'processing' ? 'awaiting' : 'failed';
}

async function getDetailsFromStripeSession(
  session: Stripe.Checkout.Session,
  locale: string,
): Promise<PurchaseDetails | null> {
  try {
    if (!canIssuePack(session.payment_status) || !session.metadata) {
      return null;
    }

    const meta = session.metadata;
    const expertClerkUserId = meta.expertClerkUserId;

    let expertImage: string | undefined;
    let expertHeadline: string | undefined;
    let expertCategory: string | undefined;
    let isTopExpert = false;
    let isVerified = false;
    let expertUsername: string | undefined;
    let resolvedExpertName = meta.expertName || 'Expert';
    let expertProfile: ExpertProfileRow | undefined;
    let expertLangs: PurchaseDetails['langs'] = {};

    if (expertClerkUserId) {
      const [profile, clerkUser] = await Promise.all([
        findExpertProfile(expertClerkUserId),
        getCachedUserById(expertClerkUserId),
      ]);
      expertProfile = profile;
      const expert = localizeExpert(expertProfile, locale);

      expertImage = expertProfile?.profilePicture ?? clerkUser?.imageUrl ?? undefined;
      expertHeadline = expert.headline;
      expertCategory = expert.category;
      expertLangs = expert.langs;
      isTopExpert = expertProfile?.isTopExpert ?? false;
      isVerified = expertProfile?.isVerified ?? false;
      expertUsername = clerkUser?.username ?? undefined;
      if (expertProfile) {
        resolvedExpertName = `${expertProfile.firstName} ${expertProfile.lastName}`;
      }
    }

    const expirationDays = Number.parseInt(meta.expirationDays || '180', 10);
    const expiresAt = new Date(session.created * 1000);
    expiresAt.setDate(expiresAt.getDate() + expirationDays);

    // Prefer the live pack (translated) over the checkout-time snapshot.
    const liveNames = await getLocalizedPackNames(meta.packId, expertProfile, locale);

    return {
      packName: liveNames?.packName || meta.packName || 'Session Pack',
      eventName: liveNames?.eventName || meta.eventName || 'Session',
      sessionsCount: Number.parseInt(meta.sessionsCount || '0', 10),
      expertName: resolvedExpertName,
      expertUsername,
      expertClerkUserId: expertClerkUserId ?? undefined,
      eventSlug: meta.eventSlug || undefined,
      expiresAt,
      buyerEmail: meta.buyerEmail || undefined,
      expertImage,
      expertHeadline,
      expertCategory,
      isTopExpert,
      isVerified,
      langs: { ...liveNames?.langs, ...expertLangs },
    };
  } catch (error) {
    console.error('Failed to retrieve Stripe session for pack success page:', error);
    return null;
  }
}

export default async function PackPurchaseSuccessPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ session_id?: string }>;
}) {
  const { locale } = await params;
  const { session_id } = await searchParams;
  const t = await getTranslations({ locale, namespace: 'SessionPacks.success' });
  const tExperts = await getTranslations({ locale, namespace: 'experts' });

  if (!session_id || !session_id.startsWith('cs_')) {
    return <GenericSuccessPage locale={locale} />;
  }

  let details = await getDetailsFromDatabase(session_id, locale);

  if (!details) {
    // Not issued yet: ask Stripe once whether it is paid, still waiting for a
    // delayed payment (e.g. Multibanco), or failed.
    const checkoutSession = await retrievePackCheckoutSession(session_id);
    if (checkoutSession) {
      const state = getPackPaymentState(checkoutSession);
      if (state === 'awaiting') return <PackPaymentStatusPage locale={locale} state="awaiting" />;
      if (state === 'failed') return <PackPaymentStatusPage locale={locale} state="failed" />;
      details = await getDetailsFromStripeSession(checkoutSession, locale);
    }
  }

  if (!details) {
    return <GenericSuccessPage locale={locale} />;
  }

  const eventBookingUrl =
    details.expertUsername && details.eventSlug
      ? `/${locale}/${details.expertUsername}/${details.eventSlug}`
      : details.expertUsername
        ? `/${locale}/${details.expertUsername}`
        : null;

  // This page already shows the buyer their pack, so it can open their packs too.
  const myPacksHref = details.buyerEmail
    ? myPacksPath(locale, details.buyerEmail, MY_PACKS_LINK_TTL_SECONDS.requested)
    : `/${locale}/my-packs`;

  return (
    <div className="min-h-[60vh] bg-background px-4 py-12 sm:px-6 lg:px-8">
      <ConfettiCelebration />
      <div className="mx-auto w-full max-w-4xl">
        {/* Success Header */}
        <div className="mb-10 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-green-100">
            <CheckCircle className="h-10 w-10 text-green-600" />
          </div>
          <h1 className="font-serif text-3xl font-light text-foreground sm:text-4xl">
            {t('title')}
          </h1>
          <p className="mt-2 text-lg text-muted-foreground">
            {t('descriptionPersonalized', {
              packName: details.packName,
              sessionsCount: details.sessionsCount,
              expertName: details.expertName,
            })}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
          {/* Expert Portrait Card */}
          {details.expertImage && (
            <div className="lg:col-span-1">
              <ExpertPortraitCard
                imageUrl={details.expertImage}
                name={details.expertName}
                headline={details.expertHeadline}
                headlineLang={details.langs?.headline}
                category={details.expertCategory}
                categoryLang={details.langs?.category}
                isTopExpert={details.isTopExpert}
                isVerified={details.isVerified}
                topExpertLabel={tExperts('topExpertBadge')}
                verifiedBadgeAlt={tExperts('verifiedBadgeAlt')}
                profileUrl={
                  details.expertUsername ? `/${locale}/${details.expertUsername}` : undefined
                }
              />
            </div>
          )}

          {/* Content Column */}
          <div className={`space-y-6 ${details.expertImage ? 'lg:col-span-2' : 'lg:col-span-3'}`}>
            {/* Purchase Summary */}
            <Card>
              <CardHeader className="pb-4">
                <CardTitle className="flex items-center gap-2 font-serif text-xl font-light">
                  <Package className="h-5 w-5" />
                  <span lang={details.langs?.packName}>{details.packName}</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">{t('eventLabel')}</span>
                  <span className="font-medium text-foreground" lang={details.langs?.eventName}>
                    {details.eventName}
                  </span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">{t('expertLabel')}</span>
                  <span className="font-medium text-foreground">{details.expertName}</span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">
                    {t('sessionsIncluded', { count: details.sessionsCount })}
                  </span>
                  <Badge className="h-5 w-5 text-eleva-primary" />
                </div>
                {details.expiresAt && (
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">
                      {t('validUntil', {
                        date: new Intl.DateTimeFormat(getIntlLocale(locale), {
                          dateStyle: 'long',
                        }).format(details.expiresAt),
                      })}
                    </span>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Promo Code Callout */}
            <div className="rounded-lg border border-eleva-primary/20 bg-eleva-primary/5 p-5">
              <div className="flex items-start gap-3">
                <Gift className="mt-0.5 h-5 w-5 shrink-0 text-eleva-primary" />
                <div>
                  <h3 className="font-medium text-foreground">{t('promoCodeTitle')}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{t('promoCodeDescription')}</p>
                </div>
              </div>
            </div>

            {/* Email Notice */}
            <div className="rounded-lg border bg-muted/50 p-4">
              <div className="flex items-center gap-3 text-sm text-muted-foreground">
                <Mail className="h-5 w-5 shrink-0" />
                <span>{t('emailNoticePersonalized', { eventName: details.eventName })}</span>
              </div>
            </div>

            {/* Next Steps */}
            <StepList
              title={t('nextSteps')}
              steps={[
                t('step1Personalized'),
                t('step2Personalized', {
                  expertName: details.expertName,
                  eventName: details.eventName,
                }),
                t('step3Personalized'),
              ]}
            />

            {/* CTAs */}
            <div className="flex flex-col gap-3 sm:flex-row">
              {eventBookingUrl && (
                <Button asChild className="flex-1">
                  <Link href={eventBookingUrl}>
                    {t('bookSession', { eventName: details.eventName })}
                  </Link>
                </Button>
              )}
              <Button asChild variant="outline" className="flex-1">
                <Link href={myPacksHref}>{t('viewMyPacks')}</Link>
              </Button>
              {details.expertUsername && (
                <Button asChild variant="ghost" className="flex-1">
                  <Link href={`/${locale}/${details.expertUsername}`}>
                    {t('viewExpertProfile', { expertName: details.expertName })}
                  </Link>
                </Button>
              )}
            </div>
          </div>
        </div>

        <SupportFooter text={t('supportText')} />
      </div>
    </div>
  );
}

/** Shown while a delayed payment is pending, or after it failed/expired. */
async function PackPaymentStatusPage({
  locale,
  state,
}: {
  locale: string;
  state: 'awaiting' | 'failed';
}) {
  const t = await getTranslations({ locale, namespace: 'SessionPacks.success' });
  const isAwaiting = state === 'awaiting';

  return (
    <div className="container flex min-h-[60vh] items-center justify-center py-16">
      <div className="mx-auto max-w-lg text-center">
        <div
          className={`mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full ${
            isAwaiting ? 'bg-amber-100' : 'bg-muted'
          }`}
        >
          <Mail className={`h-8 w-8 ${isAwaiting ? 'text-amber-600' : 'text-muted-foreground'}`} />
        </div>
        <h1 className="text-2xl font-semibold text-foreground">
          {isAwaiting ? t('pendingTitle') : t('paymentFailedTitle')}
        </h1>
        <p className="mt-2 text-muted-foreground">
          {isAwaiting ? t('pendingDescription') : t('paymentFailedDescription')}
        </p>
        <div className="mt-6 flex flex-col gap-3">
          <Button asChild variant="outline" className="w-full">
            <Link href={`/${locale}`}>{t('browseExperts')}</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}

async function GenericSuccessPage({ locale }: { locale: string }) {
  const t = await getTranslations({ locale, namespace: 'SessionPacks.success' });

  return (
    <div className="container flex min-h-[60vh] items-center justify-center py-16">
      <div className="mx-auto max-w-lg text-center">
        <div className="mb-6">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-green-100">
            <CheckCircle className="h-8 w-8 text-green-600" />
          </div>
          <h1 className="text-2xl font-semibold text-foreground">{t('title')}</h1>
          <p className="mt-2 text-muted-foreground">{t('description')}</p>
        </div>

        <div className="mb-6 rounded-lg border bg-muted/50 p-4">
          <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <Mail className="h-4 w-4 shrink-0" />
            <span>{t('emailNotice')}</span>
          </div>
        </div>

        <StepList title={t('nextSteps')} steps={[t('step1'), t('step2'), t('step3'), t('step4')]} />

        <div className="mt-6 flex flex-col gap-3">
          <Button asChild className="w-full">
            <Link href={`/${locale}/my-packs`}>{t('viewMyPacks')}</Link>
          </Button>
          <Button asChild variant="outline" className="w-full">
            <Link href={`/${locale}`}>{t('browseExperts')}</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
