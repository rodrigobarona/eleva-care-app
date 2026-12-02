'use client';

import { PrivateBookingLinkDialog } from '@/components/features/booking/PrivateBookingLinkDialog';
import { ShareKitDialog } from '@/components/features/share/ShareKitDialog';
import { Button } from '@/components/ui/button';
import { Copy, CopyCheck, Send, Share2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import React from 'react';
import { toast } from 'sonner';

export type DashboardBookingLinks = {
  /** The expert's public booking page. */
  profileUrl: string;
  username: string;
  events: Array<{ id: string; name: string; isActive: boolean }>;
};

/** "Copy booking link", the share kit and "Send private link" at the top of the dashboard. */
export function DashboardQuickActions({ links }: { links: DashboardBookingLinks }) {
  const t = useTranslations('app.dashboard.quickActions');
  const tShare = useTranslations('app.share');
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

  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" size="sm" onClick={copy}>
        {copied ? <CopyCheck aria-hidden /> : <Copy aria-hidden />}
        {t('copyLink')}
      </Button>
      <ShareKitDialog
        username={links.username}
        target={{ kind: 'profile' }}
        trigger={
          <Button variant="outline" size="sm">
            <Share2 aria-hidden />
            {tShare('button')}
          </Button>
        }
      />
      {links.events.length > 0 && (
        <PrivateBookingLinkDialog
          username={links.username}
          events={links.events}
          trigger={
            <Button size="sm">
              <Send aria-hidden />
              {t('sendPrivateLink')}
            </Button>
          }
        />
      )}
    </div>
  );
}
