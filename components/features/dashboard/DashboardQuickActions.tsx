'use client';

import { PrivateBookingLinkDialog } from '@/components/features/booking/PrivateBookingLinkDialog';
import { Button } from '@/components/ui/button';
import { Copy, CopyCheck, Send } from 'lucide-react';
import React from 'react';
import { toast } from 'sonner';

export type DashboardBookingLinks = {
  /** The expert's public booking page. */
  profileUrl: string;
  username: string;
  events: Array<{ id: string; name: string; isActive: boolean }>;
};

/** "Copy booking link" and "Send private link" at the top of the dashboard. */
export function DashboardQuickActions({ links }: { links: DashboardBookingLinks }) {
  const [copied, setCopied] = React.useState(false);

  const copy = () => {
    navigator.clipboard
      .writeText(links.profileUrl)
      .then(() => {
        setCopied(true);
        toast.success('Booking link copied');
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => toast.error('Could not copy the link'));
  };

  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" size="sm" onClick={copy}>
        {copied ? <CopyCheck className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
        Copy booking link
      </Button>
      {links.events.length > 0 && (
        <PrivateBookingLinkDialog
          username={links.username}
          events={links.events}
          trigger={
            <Button size="sm">
              <Send className="mr-2 h-4 w-4" />
              Send private link
            </Button>
          }
        />
      )}
    </div>
  );
}
