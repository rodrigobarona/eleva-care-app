'use client';

import { PrivateBookingLinkDialog } from '@/components/features/booking/PrivateBookingLinkDialog';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Copy, CopyCheck, Mail, Phone, Send } from 'lucide-react';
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
  const [copied, setCopied] = React.useState(false);

  const copyEmail = () => {
    navigator.clipboard
      .writeText(email)
      .then(() => {
        setCopied(true);
        toast.success('Email copied');
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => toast.error('Could not copy the email'));
  };

  return (
    <TooltipProvider>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" asChild>
          <a href={`mailto:${email}`}>
            <Mail className="mr-2 h-4 w-4" />
            Email
          </a>
        </Button>
        {phone && (
          <Button variant="outline" size="sm" asChild>
            <a href={`tel:${phone.replace(/[^\d+]/g, '')}`}>
              <Phone className="mr-2 h-4 w-4" />
              Call
            </a>
          </Button>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="outline" size="sm" aria-label="Copy email" onClick={copyEmail}>
              {copied ? <CopyCheck className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            </Button>
          </TooltipTrigger>
          <TooltipContent>Copy email</TooltipContent>
        </Tooltip>
        {booking && booking.events.length > 0 && (
          <PrivateBookingLinkDialog
            username={booking.username}
            events={booking.events}
            defaultGuestEmail={email}
            trigger={
              <Button size="sm">
                <Send className="mr-2 h-4 w-4" />
                Send booking link
              </Button>
            }
          />
        )}
      </div>
    </TooltipProvider>
  );
}
