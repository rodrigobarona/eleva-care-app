'use client';

import * as Sentry from '@sentry/nextjs';
import { ErrorState, PageContainer } from '@/components/shared/page';
import { useRouter } from 'next/navigation';
import { useEffect, useTransition } from 'react';

/**
 * Errors in a private page render here, inside the app layout, so the sidebar
 * stays and the expert can retry or go elsewhere.
 */
export default function PrivateError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const router = useRouter();
  const [retrying, startRetry] = useTransition();

  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <PageContainer>
      <ErrorState
        retrying={retrying}
        onRetry={() =>
          startRetry(() => {
            // Re-run the server render, then the client one.
            router.refresh();
            reset();
          })
        }
      />
    </PageContainer>
  );
}
