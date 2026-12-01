'use client';

import { Callout } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  type ConnectElementTagName,
  loadConnectAndInitialize,
  type StripeConnectInstance,
} from '@stripe/connect-js';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

type StripeConnectWidgetsProps = {
  enabled: boolean;
};

function createWidget(
  connectInstance: StripeConnectInstance,
  container: HTMLDivElement,
  tagName: ConnectElementTagName,
): () => void {
  const element = connectInstance.create(tagName);
  container.replaceChildren(element);
  return () => {
    element.remove();
    container.replaceChildren();
  };
}

export function StripeConnectWidgets({ enabled }: StripeConnectWidgetsProps) {
  const balancesRef = useRef<HTMLDivElement | null>(null);
  const payoutsRef = useRef<HTMLDivElement | null>(null);
  const t = useTranslations('earnings.stripeWidgets');
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(enabled);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const publishableKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;

    let cleanupBalances: () => void = () => {};
    let cleanupPayouts: () => void = () => {};
    let isCancelled = false;

    async function initializeWidgets() {
      if (!publishableKey) {
        if (!isCancelled) {
          setError('Stripe publishable key is missing.');
          setIsLoading(false);
        }
        return;
      }

      if (!balancesRef.current || !payoutsRef.current) {
        return;
      }

      try {
        const connectInstance = loadConnectAndInitialize({
          publishableKey,
          fetchClientSecret: async () => {
            const response = await fetch('/api/stripe/connect/account-session', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ scope: 'earnings' }),
            });

            const payload = await response.json();

            if (!response.ok || !payload.clientSecret) {
              throw new Error(payload.error || 'Failed to load Stripe Connect widgets.');
            }

            return payload.clientSecret;
          },
        });

        cleanupBalances = createWidget(connectInstance, balancesRef.current, 'balances');
        cleanupPayouts = createWidget(connectInstance, payoutsRef.current, 'payouts-list');

        if (!isCancelled) {
          setError(null);
          setIsLoading(false);
        }
      } catch (widgetError) {
        if (!isCancelled) {
          setError(
            widgetError instanceof Error ? widgetError.message : 'Failed to render Stripe widgets.',
          );
          setIsLoading(false);
        }
      }
    }

    void initializeWidgets();

    return () => {
      isCancelled = true;
      cleanupBalances();
      cleanupPayouts();
    };
  }, [enabled]);

  useEffect(() => {
    if (error) console.error('[earnings] Stripe Connect widgets failed to load:', error);
  }, [error]);

  if (!enabled) {
    return (
      <Callout
        tone="warning"
        title={t('notConnectedTitle')}
        action={
          <Button asChild size="sm" variant="outline">
            <Link href="/account/billing">{t('notConnectedAction')}</Link>
          </Button>
        }
      >
        {t('notConnectedDescription')}
      </Callout>
    );
  }

  if (error) {
    return (
      <Callout tone="danger" title={t('errorTitle')}>
        {t('errorDescription')}
      </Callout>
    );
  }

  return (
    <div className="space-y-6" aria-busy={isLoading || undefined}>
      <div className="relative min-h-[220px]">
        {isLoading && <Skeleton className="absolute inset-0 rounded-lg" aria-hidden />}
        <div ref={balancesRef} />
      </div>
      <div className="relative min-h-[320px]">
        {isLoading && <Skeleton className="absolute inset-0 rounded-lg" aria-hidden />}
        <div ref={payoutsRef} />
      </div>
    </div>
  );
}
