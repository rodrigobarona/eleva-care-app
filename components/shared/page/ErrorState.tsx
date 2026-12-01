'use client';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { CloudOff, RotateCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

type ErrorStateProps = {
  title?: ReactNode;
  description?: ReactNode;
  /** Retry handler; the button is hidden without one. */
  onRetry?: () => void;
  retrying?: boolean;
  /** `page` for route errors, `section` inside a page. */
  variant?: 'page' | 'section';
  className?: string;
};

/** What the expert app shows when something couldn't be loaded. */
export function ErrorState({
  title,
  description,
  onRetry,
  retrying,
  variant = 'page',
  className,
}: ErrorStateProps) {
  const t = useTranslations('app.common');

  if (variant === 'section') {
    return (
      <div
        role="alert"
        className={cn(
          'flex flex-col items-start gap-3 rounded-lg border border-dashed border-eleva-neutral-200 px-4 py-5 sm:flex-row sm:items-center sm:justify-between',
          className,
        )}
      >
        <div className="flex items-center gap-3 text-sm text-eleva-neutral-900/70">
          <CloudOff className="size-4 shrink-0 text-eleva-neutral-900/50" aria-hidden />
          {title ?? t('error.section')}
        </div>
        {onRetry ? (
          <Button variant="outline" size="sm" onClick={onRetry} loading={retrying}>
            {t('tryAgain')}
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <div
      role="alert"
      className={cn(
        'mx-auto flex max-w-md flex-col items-center px-6 py-16 text-center',
        className,
      )}
    >
      <span className="mb-4 flex size-12 items-center justify-center rounded-full bg-eleva-primary/10 text-eleva-primary">
        <CloudOff className="size-6" aria-hidden />
      </span>
      <h1 className="font-serif text-2xl font-normal tracking-tight text-eleva-primary">
        {title ?? t('error.title')}
      </h1>
      <p className="mt-2 text-sm leading-6 text-eleva-neutral-900/70">
        {description ?? t('error.description')}
      </p>
      {onRetry ? (
        <Button className="mt-6" onClick={onRetry} loading={retrying}>
          {!retrying ? <RotateCw aria-hidden /> : null}
          {t('tryAgain')}
        </Button>
      ) : null}
    </div>
  );
}
