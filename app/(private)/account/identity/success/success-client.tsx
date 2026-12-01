'use client';

import { Callout, Panel } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

/** After Stripe Identity: creates the Connect account and opens its onboarding. */
export function IdentitySuccess({ country }: { country: string }) {
  const t = useTranslations('app.billing.success');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  const setupConnect = async () => {
    setLoading(true);
    setError(false);
    let leavingPage = false;

    try {
      const response = await fetch('/api/stripe/connect/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        // The expert's own country (the same one the billing page uses).
        body: JSON.stringify({ country }),
      });

      if (!response.ok) {
        console.error('API error:', response.status, await response.text());
        setError(true);
        return;
      }

      const data = await response.json();

      if (data.success && data.onboardingUrl) {
        // Redirect to Stripe Connect onboarding (external)
        leavingPage = true;
        window.location.href = data.onboardingUrl;
      } else {
        console.error(data.error || 'Failed to create Connect account');
        setError(true);
      }
    } catch (error) {
      console.error('Error creating Connect account:', error);
      setError(true);
    } finally {
      if (!leavingPage) setLoading(false);
    }
  };

  return (
    <Panel className="space-y-5">
      <Callout tone="success" title={t('title')}>
        {t('body')}
      </Callout>
      {error ? <Callout tone="danger">{t('error')}</Callout> : null}
      <Button onClick={setupConnect} loading={loading}>
        {loading ? t('settingUp') : t('setUp')}
      </Button>
    </Panel>
  );
}
