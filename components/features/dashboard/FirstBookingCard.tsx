'use client';

import { PrivateBookingLinkDialog } from '@/components/features/booking/PrivateBookingLinkDialog';
import { Panel, SectionHeading, StatusBadge } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { Copy, CopyCheck, Package, Send, Share2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import React from 'react';
import { toast } from 'sonner';

import type { DashboardBookingLinks } from './DashboardQuickActions';

/**
 * After setup, until the first booking: the three things that bring in the
 * first clients. Disappears once anyone has booked.
 */
export function FirstBookingCard({
  links,
  hasPack,
}: {
  links: DashboardBookingLinks;
  hasPack: boolean;
}) {
  const t = useTranslations('app.dashboard.firstBooking');
  const [copied, setCopied] = React.useState(false);

  const copy = () => {
    navigator.clipboard
      .writeText(links.profileUrl)
      .then(() => {
        setCopied(true);
        toast.success(t('copied'));
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => toast.error(t('copyFailed')));
  };

  const steps = [
    {
      key: 'share',
      icon: Share2,
      action: (
        <Button size="sm" variant="outline" onClick={copy}>
          {copied ? <CopyCheck aria-hidden /> : <Copy aria-hidden />}
          {t('share.action')}
        </Button>
      ),
    },
    {
      key: 'invite',
      icon: Send,
      action:
        links.events.length > 0 ? (
          <PrivateBookingLinkDialog
            username={links.username}
            events={links.events}
            trigger={
              <Button size="sm" variant="outline">
                {t('invite.action')}
              </Button>
            }
          />
        ) : null,
    },
    {
      key: 'pack',
      icon: Package,
      action: hasPack ? (
        <StatusBadge tone="success">{t('pack.done')}</StatusBadge>
      ) : (
        <Button size="sm" variant="outline" asChild>
          <Link href="/booking/packs/new">{t('pack.action')}</Link>
        </Button>
      ),
    },
  ] as const;

  return (
    <section aria-labelledby="dashboard-first-booking" className="space-y-3">
      <SectionHeading
        id="dashboard-first-booking"
        title={t('title')}
        description={t('description')}
      />
      <Panel variant="list">
        {steps.map(({ key, icon: Icon, action }) => (
          <div
            key={key}
            className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex min-w-0 items-start gap-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-eleva-primary/10 text-eleva-primary">
                <Icon className="size-4" aria-hidden />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-eleva-neutral-900">{t(`${key}.title`)}</p>
                <p className="mt-0.5 text-sm text-eleva-neutral-900/60">
                  {t(`${key}.description`)}
                </p>
              </div>
            </div>
            {action && <div className="shrink-0 pl-11 sm:pl-0">{action}</div>}
          </div>
        ))}
      </Panel>
    </section>
  );
}
