'use client';

import { ErrorState } from '@/components/shared/page';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';

/**
 * A part of a server-rendered page that failed to load on its own, with a
 * retry that re-renders the page on the server (the rest stays as it is).
 */
export function SectionError({ title, className }: { title: string; className?: string }) {
  const router = useRouter();
  const [retrying, startTransition] = useTransition();

  return (
    <ErrorState
      variant="section"
      title={title}
      className={className}
      retrying={retrying}
      onRetry={() => startTransition(() => router.refresh())}
    />
  );
}
