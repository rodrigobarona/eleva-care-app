'use client';

import { PrivateBookingLinkDialog } from '@/components/features/booking/PrivateBookingLinkDialog';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Copy, CopyCheck, Mail, Phone, Send } from 'lucide-react';
import { useTranslations } from 'next-intl';
import React from 'react';
import { toast } from 'sonner';

export type ClientBookingLink = {
  username: string;
  events: Array<{ id: string; name: string; isActive: boolean }>;
};

/** Contact buttons and "Send booking link" on a client's page. */
export function ClientActions({
  email,
  phone,
  booking,
}: {
  email: string;
  phone: string | null;
  booking: ClientBookingLink | null;
}) {
  const t = useTranslations('app.clients.actions');
  const [copied, setCopied] = React.useState(false);

  const copyEmail = () => {
    navigator.clipboard
      .writeText(email)
      .then(() => {
        setCopied(true);
        toast.success(t('emailCopied'));
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => toast.error(t('copyFailed')));
  };

  return (
    <TooltipProvider>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" asChild>
          <a href={`mailto:${email}`}>
            <Mail aria-hidden />
            {t('email')}
          </a>
        </Button>
        {phone && (
          <Button variant="outline" size="sm" asChild>
            <a href={`tel:${phone.replace(/[^\d+]/g, '')}`}>
              <Phone aria-hidden />
              {t('call')}
            </a>
          </Button>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="outline" size="sm" aria-label={t('copyEmail')} onClick={copyEmail}>
              {copied ? <CopyCheck aria-hidden /> : <Copy aria-hidden />}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('copyEmail')}</TooltipContent>
        </Tooltip>
        {booking && booking.events.length > 0 && (
          <PrivateBookingLinkDialog
            username={booking.username}
            events={booking.events}
            defaultGuestEmail={email}
            trigger={
              <Button size="sm">
                <Send aria-hidden />
                {t('sendBookingLink')}
              </Button>
            }
          />
        )}
      </div>
    </TooltipProvider>
  );
}
