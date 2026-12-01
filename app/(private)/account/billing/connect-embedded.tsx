'use client';

import { Skeleton } from '@/components/ui/skeleton';
import { getIntlLocale } from '@/lib/i18n/utils';
import {
  loadConnectAndInitialize,
  type LoadError,
  type StripeConnectInstance,
} from '@stripe/connect-js';
import { useLocale } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

type ConnectEmbeddedProps = {
  /** `onboarding` until Stripe has the account details, then `management`. */
  mode: 'onboarding' | 'management';
  /** Onboarding closed by the expert (finished or left for later). */
  onExit: () => void;
  /** The embedded components couldn't be loaded; show the hosted fallback. */
  onLoadError: () => void;
};

// Eleva theme for Stripe's components (eleva-primary, neutral-900, borders).
const APPEARANCE = {
  variables: {
    colorPrimary: '#006D77',
    colorText: '#1F2937',
    borderRadius: '8px',
    fontFamily: 'inherit',
  },
};

async function fetchClientSecret(): Promise<string> {
  const response = await fetch('/api/stripe/connect/account-session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scope: 'billing' }),
  });
  const payload = await response.json();
  if (!response.ok || !payload.clientSecret) {
    throw new Error(payload.error || 'Failed to create a Stripe account session');
  }
  return payload.clientSecret;
}

/**
 * Stripe Connect embedded components for the billing page: a requirements
 * banner plus onboarding (unfinished accounts) or account management (bank
 * details, personal info). Account status still comes from the webhook and
 * the server render; this only hosts Stripe's UI inside the app.
 */
export function ConnectEmbedded({ mode, onExit, onLoadError }: ConnectEmbeddedProps) {
  const locale = useLocale();
  const bannerRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useRef<HTMLDivElement | null>(null);
  const [loading, setLoading] = useState(true);

  // Keep the latest callbacks without re-creating Stripe's elements.
  const onExitRef = useRef(onExit);
  const onLoadErrorRef = useRef(onLoadError);
  useEffect(() => {
    onExitRef.current = onExit;
    onLoadErrorRef.current = onLoadError;
  }, [onExit, onLoadError]);

  useEffect(() => {
    const publishableKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
    const bannerContainer = bannerRef.current;
    const mainContainer = mainRef.current;
    if (!bannerContainer || !mainContainer) return;

    if (!publishableKey) {
      console.error('[billing] NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is missing');
      onLoadErrorRef.current();
      return;
    }

    let cancelled = false;
    let connectInstance: StripeConnectInstance;
    try {
      connectInstance = loadConnectAndInitialize({
        publishableKey,
        fetchClientSecret,
        appearance: APPEARANCE,
        locale: getIntlLocale(locale),
      });
    } catch (error) {
      console.error('[billing] Stripe Connect failed to initialize:', error);
      onLoadErrorRef.current();
      return;
    }

    const handleLoadError = ({ error, elementTagName }: LoadError) => {
      console.error('[billing] Stripe embedded component failed to load:', elementTagName, error);
      if (!cancelled) onLoadErrorRef.current();
    };
    const handleLoaderStart = () => {
      if (!cancelled) setLoading(false);
    };

    const banner = connectInstance.create('notification-banner');
    banner.setOnLoadError(handleLoadError);
    bannerContainer.replaceChildren(banner);

    if (mode === 'onboarding') {
      const onboarding = connectInstance.create('account-onboarding');
      onboarding.setOnLoaderStart(handleLoaderStart);
      onboarding.setOnLoadError(handleLoadError);
      onboarding.setOnExit(() => onExitRef.current());
      mainContainer.replaceChildren(onboarding);
    } else {
      const management = connectInstance.create('account-management');
      management.setOnLoaderStart(handleLoaderStart);
      management.setOnLoadError(handleLoadError);
      mainContainer.replaceChildren(management);
    }

    return () => {
      cancelled = true;
      bannerContainer.replaceChildren();
      mainContainer.replaceChildren();
    };
  }, [mode, locale]);

  return (
    <div className="space-y-4" aria-busy={loading || undefined}>
      <div ref={bannerRef} />
      <div className="relative min-h-[320px]">
        {loading ? <Skeleton className="absolute inset-0 rounded-lg" aria-hidden /> : null}
        <div ref={mainRef} />
      </div>
    </div>
  );
}
