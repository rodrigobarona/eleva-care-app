'use client';

import {
  Callout,
  Panel,
  PanelHeader,
  StatusBadge,
  type StatusTone,
} from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Link as LocalizedLink } from '@/lib/i18n/navigation';
import { useUser } from '@clerk/nextjs';
import { loadStripe, type Stripe, type StripeConstructorOptions } from '@stripe/stripe-js';
import { ShieldCheck } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

// Constants for polling configuration
const INITIAL_POLL_INTERVAL = Number(
  process.env.NEXT_PUBLIC_VERIFICATION_INITIAL_POLL_INTERVAL || '5000',
); // 5 seconds
const MAX_POLL_INTERVAL = Number(process.env.NEXT_PUBLIC_VERIFICATION_MAX_POLL_INTERVAL || '30000'); // 30 seconds
const BACKOFF_FACTOR = Number(process.env.NEXT_PUBLIC_VERIFICATION_BACKOFF_FACTOR || '1.5');
const MAX_POLL_ATTEMPTS = Number(process.env.NEXT_PUBLIC_VERIFICATION_MAX_POLL_ATTEMPTS || '30'); // Stop polling after ~5 minutes with backoff

const VERIFICATION_STATUSES = [
  'not_started',
  'requires_input',
  'processing',
  'verified',
  'canceled',
  'failed',
] as const;

type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

const STATUS_TONES: Record<VerificationStatus, StatusTone> = {
  not_started: 'neutral',
  requires_input: 'warning',
  processing: 'info',
  verified: 'success',
  canceled: 'neutral',
  failed: 'danger',
};

/** Redirect targets accepted in `?redirectTo=` once the identity is verified. */
const REDIRECTS: Record<string, string> = {
  billing: '/account/billing',
  connect: '/account/billing',
  setup: '/setup',
};

const stripePromises = new Map<string, Promise<Stripe | null>>();

/** Stripe.js for the in-page Identity modal, loaded once per locale. */
function getStripe(locale: string): Promise<Stripe | null> {
  const publishableKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
  if (!publishableKey) return Promise.resolve(null);
  let promise = stripePromises.get(locale);
  if (!promise) {
    promise = loadStripe(publishableKey, {
      locale: locale as StripeConstructorOptions['locale'],
    });
    stripePromises.set(locale, promise);
  }
  return promise;
}

/** Where `?redirectTo=` asks to go once verified (unknown values go to billing). */
function getRedirectTarget(): { url: string; known: boolean } | null {
  const redirectTo = new URLSearchParams(window.location.search).get('redirectTo');
  if (redirectTo === null) return null;
  const url = REDIRECTS[redirectTo];
  if (!url) console.warn(`Unrecognized redirectTo parameter: ${redirectTo}`);
  return { url: url ?? '/account/billing', known: Boolean(url) };
}

interface VerificationData {
  expiresAt: string;
  startedAt: string;
}

function getVerificationStarted(): VerificationData | null {
  const data = localStorage.getItem('verification_started');
  if (!data) return null;

  try {
    const parsed = JSON.parse(data);
    // Validate that the parsed data has the expected properties
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'expiresAt' in parsed &&
      'startedAt' in parsed
    ) {
      return parsed as VerificationData;
    }
    return null;
  } catch {
    return null;
  }
}

function setVerificationStarted() {
  const expiresAt = new Date();
  expiresAt.setMinutes(expiresAt.getMinutes() + 30); // 30 minute expiration

  const verificationData: VerificationData = {
    startedAt: new Date().toISOString(),
    expiresAt: expiresAt.toISOString(),
  };

  localStorage.setItem('verification_started', JSON.stringify(verificationData));
}

function clearVerificationStarted() {
  localStorage.removeItem('verification_started');
  localStorage.removeItem('verification_timestamp');
}

/**
 * Identity verification status and the button that starts Stripe Identity.
 * Reads the status on mount and polls while a verification is in progress.
 */
export function IdentityVerification() {
  const t = useTranslations('app.billing.identity');
  const locale = useLocale();
  const router = useRouter();
  const { user: clerkUser } = useUser();
  const [verificationStatus, setVerificationStatus] = useState<VerificationStatus>('not_started');
  const [checking, setChecking] = useState(true);
  const [starting, setStarting] = useState(false);
  const pollAttempts = useRef(0);
  const currentInterval = useRef(INITIAL_POLL_INTERVAL);

  // Check verification status from database on initial load
  useEffect(() => {
    const checkInitialStatus = async () => {
      try {
        const response = await fetch('/api/stripe/identity/verification/status');
        const data = await response.json();

        if (data.verified) {
          setVerificationStatus('verified');
          // Clear any stale local storage data
          clearVerificationStarted();

          // If verified, continue to where the expert came from
          const target = getRedirectTarget();
          if (target) {
            if (target.known) {
              toast.success(t('toasts.alreadyVerifiedRedirect'), {
                description: t('toasts.alreadyVerifiedRedirectDescription'),
              });
            } else {
              toast.success(t('toasts.verified'), { description: t('toasts.verifiedDescription') });
            }

            // Short delay before redirect
            setTimeout(() => router.push(target.url), 1500);
          }
        } else if (data.status) {
          setVerificationStatus(data.status);
          // If verification is in progress, setup polling
          if (
            data.status !== 'canceled' &&
            data.status !== 'failed' &&
            data.status !== 'not_started'
          ) {
            setVerificationStarted();
          }
        }
      } catch (error) {
        console.error('Error checking initial verification status:', error);
        // Fall back to local storage check for offline usage
        if (getVerificationStarted()) {
          setVerificationStatus('processing');
        }
      } finally {
        setChecking(false);
      }
    };

    checkInitialStatus();
  }, [router, t]);

  // Check verification status with polling if verification was started
  useEffect(() => {
    // Only start polling if verification is in progress
    if (!getVerificationStarted() || verificationStatus === 'verified') return;

    const checkVerification = async () => {
      // Only check status if verification was started and hasn't expired
      if (!getVerificationStarted()) return false;

      try {
        const response = await fetch('/api/stripe/identity/verification/status');
        const data = await response.json();

        // Handle terminal states
        if (data.verified || data.status === 'canceled' || data.status === 'failed') {
          clearVerificationStarted();

          if (data.verified) {
            setVerificationStatus('verified');
            toast.success(t('toasts.verified'), { description: t('toasts.verifiedDescription') });
            // Verified in this tab (in-page modal): continue the setup flow.
            const target = getRedirectTarget();
            if (target) setTimeout(() => router.push(target.url), 1500);
          } else {
            setVerificationStatus(data.status);
            toast.error(t('toasts.unsuccessful'), {
              description: data.status === 'canceled' ? t('toasts.canceled') : t('toasts.failed'),
            });
          }
          return true; // Signal completion for any terminal state
        }

        setVerificationStatus(data.status);
        return false; // Continue polling for non-terminal states
      } catch (error) {
        console.error('Error checking verification status:', error);
        return false;
      }
    };

    const pollWithBackoff = () => {
      if (pollAttempts.current >= MAX_POLL_ATTEMPTS) {
        // Clear stale verification data if max attempts reached
        clearVerificationStarted();
        return;
      }

      pollAttempts.current++;
      currentInterval.current = Math.min(
        currentInterval.current * BACKOFF_FACTOR,
        MAX_POLL_INTERVAL,
      );

      checkVerification().then((isComplete) => {
        if (!isComplete) {
          setTimeout(pollWithBackoff, currentInterval.current);
        }
      });
    };

    // Initial check
    checkVerification().then((isComplete) => {
      if (!isComplete) {
        setTimeout(pollWithBackoff, INITIAL_POLL_INTERVAL);
      }
    });

    return () => {
      pollAttempts.current = MAX_POLL_ATTEMPTS; // Stop polling on unmount
    };
  }, [verificationStatus, t, router]);

  /** Reads the status once (after the in-page modal closes). */
  const refreshStatus = async () => {
    try {
      const response = await fetch('/api/stripe/identity/verification/status');
      const data = await response.json();
      if (data.verified) {
        clearVerificationStarted();
        setVerificationStatus('verified');
      } else if (data.status) {
        setVerificationStatus(data.status);
      }
    } catch (error) {
      console.error('Error refreshing verification status:', error);
    }
  };

  /**
   * Stripe Identity in a modal on this page. Returns false when Stripe.js
   * couldn't load, so the caller can fall back to the hosted page.
   */
  const verifyInPage = async (clientSecret: string): Promise<boolean> => {
    let stripe: Stripe | null = null;
    try {
      stripe = await getStripe(locale);
    } catch (error) {
      console.error('Stripe.js failed to load:', error);
    }
    if (!stripe) return false;

    const { error } = await stripe.verifyIdentity(clientSecret);

    if (!error) {
      // Submitted: Stripe now processes it. Poll until it settles.
      pollAttempts.current = 0;
      currentInterval.current = INITIAL_POLL_INTERVAL;
      setVerificationStarted();
    } else if (error.code !== 'session_cancelled') {
      console.error('Identity verification modal error:', error.code, error.message);
      toast.error(t('toasts.startFailed'), { description: t('toasts.generic') });
    }
    // Closed or submitted: show the current status (the webhook updates it too).
    await refreshStatus();
    return true;
  };

  const startVerification = async () => {
    setStarting(true);

    // Check if there's an ongoing verification
    const verificationData = getVerificationStarted();
    if (verificationData) {
      const now = Date.now();
      const expiresAt = new Date(verificationData.expiresAt).getTime();

      if (now < expiresAt) {
        const minutesRemaining = Math.ceil((expiresAt - now) / (1000 * 60));
        toast.error(t('toasts.inProgress'), {
          description: t('toasts.inProgressDescription', { minutes: minutesRemaining }),
        });
        setStarting(false);
        return;
      }
    }

    let leavingPage = false;
    try {
      const response = await fetch('/api/stripe/identity/verification', {
        method: 'POST',
      });

      if (!response.ok) {
        const errorText = await response.text();
        let errorMessage = t('toasts.generic');

        try {
          const errorData = JSON.parse(errorText);
          if (response.status === 429 && errorData.cooldownRemaining) {
            errorMessage = t('toasts.rateLimited', {
              seconds: Number(errorData.cooldownRemaining),
            });
          }
        } catch {
          // Not JSON; keep the generic message.
        }

        if (response.status === 403) {
          errorMessage = t('toasts.forbidden');
        } else if (response.status === 500) {
          errorMessage = t('toasts.serverError');
        } else if (response.status === 503) {
          errorMessage = t('toasts.unavailable');
        }

        console.error('Identity verification start failed:', response.status, errorText);
        toast.error(t('toasts.startFailed'), { description: errorMessage });
        return;
      }

      const data = await response.json();

      // Preferred: Stripe's modal on this page. The hosted page (and its
      // callback route) remains the fallback when Stripe.js can't load or
      // the server returned no client secret.
      if (data.clientSecret && (await verifyInPage(data.clientSecret))) {
        return;
      }

      if (data.redirectUrl) {
        // Reset polling state for new verification
        pollAttempts.current = 0;
        currentInterval.current = INITIAL_POLL_INTERVAL;

        // Track that verification was started with expiration
        setVerificationStarted();

        // Redirect to Stripe's verification flow (external)
        leavingPage = true;
        window.location.href = data.redirectUrl;
      } else if (data.success && data.status === 'verified') {
        setVerificationStatus('verified');
        toast.success(t('toasts.alreadyVerified'), {
          description: t('toasts.alreadyVerifiedDescription'),
        });
      } else {
        console.error('Identity verification start failed:', data.error);
        toast.error(t('toasts.startFailed'), { description: t('toasts.generic') });
      }
    } catch (error) {
      console.error('Error starting identity verification:', error);
      toast.error(t('toasts.startFailed'), {
        description: error instanceof TypeError ? t('toasts.network') : t('toasts.generic'),
      });
    } finally {
      if (!leavingPage) setStarting(false);
    }
  };

  const status = VERIFICATION_STATUSES.includes(verificationStatus)
    ? verificationStatus
    : 'not_started';
  // Once the payout account is set up too, there is nothing left to continue to.
  const payoutsReady =
    (clerkUser?.unsafeMetadata?.expertSetup as Record<string, unknown> | undefined)?.payment ===
    true;

  return (
    <div className="space-y-6">
      <Panel className="space-y-5">
        <PanelHeader
          title={t('statusTitle')}
          actions={
            checking ? (
              <Skeleton className="h-5 w-24 rounded-full" />
            ) : (
              <StatusBadge tone={STATUS_TONES[status]} dot>
                {t(`status.${status}`)}
              </StatusBadge>
            )
          }
        />

        {checking ? (
          <div className="space-y-3" aria-busy="true" aria-live="polite">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-9 w-40" />
          </div>
        ) : (
          <>
            {/* What's needed only matters before verifying. */}
            {status !== 'verified' && (
              <div className="text-sm text-eleva-neutral-900/80">
                <p>{t('needs')}</p>
                <ul className="ml-5 mt-2 list-disc space-y-1">
                  <li>{t('needsId')}</li>
                  <li>{t('needsSelfie')}</li>
                </ul>
              </div>
            )}

            {status === 'verified' ? (
              <Callout tone="success" title={t('verifiedTitle')}>
                {payoutsReady ? t('verifiedPayoutsReady') : t('verifiedDescription')}
              </Callout>
            ) : status === 'requires_input' ? (
              <Callout tone="warning" title={t('requiresInput')} />
            ) : status === 'processing' ? (
              <Callout tone="info" title={t('processing')} />
            ) : (
              <Callout tone="info" title={t('pending')} />
            )}

            <div>
              {status === 'verified' ? (
                payoutsReady ? (
                  <Button variant="outline" onClick={() => router.push('/account/billing')}>
                    {t('openBilling')}
                  </Button>
                ) : (
                  <Button onClick={() => router.push('/account/billing')}>{t('continue')}</Button>
                )
              ) : (
                <Button onClick={startVerification} loading={starting}>
                  {starting ? t('starting') : t('start')}
                </Button>
              )}
            </div>
          </>
        )}
      </Panel>

      <Callout tone="info" icon={ShieldCheck} title={t('privacy.title')}>
        <div className="space-y-2">
          <p>
            {t.rich('privacy.notice', {
              privacy: (chunks) => (
                <LocalizedLink
                  href="/legal/privacy"
                  className="font-medium text-eleva-primary underline underline-offset-4"
                >
                  {chunks}
                </LocalizedLink>
              ),
              dpa: (chunks) => (
                <LocalizedLink
                  href="/trust/dpa"
                  className="font-medium text-eleva-primary underline underline-offset-4"
                >
                  {chunks}
                </LocalizedLink>
              ),
            })}
          </p>
          <p>{t('privacy.security')}</p>
          <div>
            <p>{t('privacy.usage')}</p>
            <ul className="ml-5 mt-1 list-disc space-y-0.5">
              <li>{t('privacy.usageFraud')}</li>
              <li>{t('privacy.usageCompliance')}</li>
              <li>{t('privacy.usageTrust')}</li>
              <li>{t('privacy.usagePayments')}</li>
            </ul>
          </div>
        </div>
      </Callout>
    </div>
  );
}
