'use client';

import { Button, type ButtonProps } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { CopyCheck, CopyX, Link2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

type CopyState = 'idle' | 'copied' | 'error';

export function CopyEventButton({
  eventSlug,
  username,
  wrapped = false,
  ...buttonProps
}: Omit<ButtonProps, 'children' | 'onClick'> & {
  eventSlug: string;
  username: string;
  wrapped?: boolean;
}) {
  const t = useTranslations('app.events');
  const [copyState, setCopyState] = useState<CopyState>('idle');

  const label =
    copyState === 'copied'
      ? t('copyLink.copied')
      : copyState === 'error'
        ? t('copyLink.failed')
        : t('copyLink.copy');

  const tooltipContent = (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          aria-label={label}
          {...buttonProps}
          onClick={() => {
            navigator.clipboard
              .writeText(`${location.origin}/${username}/${eventSlug}`)
              .then(() => {
                setCopyState('copied');
                setTimeout(() => setCopyState('idle'), 2000);
              })
              .catch(() => {
                setCopyState('error');
                setTimeout(() => setCopyState('idle'), 2000);
              });
          }}
        >
          {copyState === 'copied' ? (
            <CopyCheck aria-hidden />
          ) : copyState === 'error' ? (
            <CopyX aria-hidden />
          ) : (
            <Link2 aria-hidden />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        <p aria-live="polite">{label}</p>
      </TooltipContent>
    </Tooltip>
  );

  return wrapped ? tooltipContent : <TooltipProvider>{tooltipContent}</TooltipProvider>;
}
