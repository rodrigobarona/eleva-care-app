'use client';

import { PageContainer, PageHeader, Panel } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';

type CallbackMessage =
  | 'checking'
  | 'verified'
  | 'requiresInput'
  | 'processing'
  | 'failed'
  | 'unknown'
  | 'error';

/** Where Stripe Identity sends the expert back to; routes on the result. */
export default function IdentityVerificationCallback() {
  const t = useTranslations('app.billing');
  const router = useRouter();
  const [isLoading, setIsLoading] = useState(false);
  const [message, setMessage] = useState<CallbackMessage>('checking');
  const [showRetryButton, setShowRetryButton] = useState(false);
  const [retryDisabled, setRetryDisabled] = useState(false);

  const checkVerificationStatus = useCallback(async () => {
    setIsLoading(true);
    setShowRetryButton(false);
    setRetryDisabled(true);
    setMessage('checking');

    try {
      const response = await fetch('/api/stripe/identity/status');
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Failed to check verification status');
      }

      switch (data.status) {
        case 'verified':
          setMessage('verified');
          router.replace('/account/identity/success');
          break;
        case 'requires_input':
          setMessage('requiresInput');
          router.replace('/account/identity');
          break;
        case 'processing':
          setMessage('processing');
          setShowRetryButton(true);
          break;
        case 'unverified':
          setMessage('failed');
          router.replace('/account/identity');
          break;
        default:
          setMessage('unknown');
          setShowRetryButton(true);
      }
    } catch (error) {
      console.error('Error checking verification status:', error);
      setMessage('error');
      setShowRetryButton(true);
    } finally {
      setIsLoading(false);
      // Enable retry after 2 seconds
      setTimeout(() => setRetryDisabled(false), 2000);
    }
  }, [router]);

  useEffect(() => {
    checkVerificationStatus();
  }, [checkVerificationStatus]);

  return (
    <PageContainer width="narrow">
      <PageHeader title={t('identity.title')} description={t('callback.description')} />
      <Panel className="flex flex-col items-center gap-3 py-10 text-center sm:py-12">
        {isLoading ? (
          <Loader2 className="size-6 animate-spin text-eleva-primary" aria-hidden />
        ) : null}
        <p className="text-base font-medium text-eleva-neutral-900" role="status">
          {t(`callback.${message}`)}
        </p>
        {showRetryButton ? (
          <div className="mt-2 flex flex-col items-center gap-2 sm:flex-row">
            <Button onClick={checkVerificationStatus} loading={retryDisabled}>
              {t('callback.retry')}
            </Button>
            <Button variant="outline" onClick={() => router.replace('/account/identity')}>
              {t('callback.back')}
            </Button>
          </div>
        ) : (
          <p className="text-sm text-eleva-neutral-900/60">{t('callback.redirecting')}</p>
        )}
      </Panel>
    </PageContainer>
  );
}
