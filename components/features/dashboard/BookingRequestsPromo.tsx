'use client';

import { Callout } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { MessageSquarePlus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import React from 'react';

const DISMISS_KEY = 'eleva:dismiss:booking-requests-promo';

/**
 * Suggests turning on "ask for a time" while it's off. An expert who doesn't
 * want it can hide the suggestion (remembered in this browser).
 */
export function BookingRequestsPromo({ fullyBooked }: { fullyBooked: boolean }) {
  const t = useTranslations('app.dashboard.requestsPromo');
  const [hidden, setHidden] = React.useState(true);

  React.useEffect(() => {
    try {
      setHidden(window.localStorage.getItem(DISMISS_KEY) === '1');
    } catch {
      setHidden(false);
    }
  }, []);

  if (hidden) return null;

  const dismiss = () => {
    setHidden(true);
    try {
      window.localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // Not remembered in private windows; hidden for now anyway.
    }
  };

  return (
    <Callout
      tone="info"
      icon={MessageSquarePlus}
      title={t('title')}
      action={
        <div className="flex items-center gap-1">
          <Button asChild size="sm" variant="outline">
            <Link href="/booking/schedule/limits#booking-requests">{t('action')}</Link>
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="size-8"
            onClick={dismiss}
            aria-label={t('dismiss')}
          >
            <X className="size-4" aria-hidden />
          </Button>
        </div>
      }
    >
      {fullyBooked ? t('descriptionFull') : t('description')}
    </Callout>
  );
}
