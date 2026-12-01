'use client';

import { Panel, SectionHeading, StatusBadge } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { declineBookingRequest, replyToBookingRequest } from '@/server/actions/booking-requests';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { Mail, Phone } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import React from 'react';
import { toast } from 'sonner';

export type BookingRequestView = {
  id: string;
  clientName: string;
  clientEmail: string;
  clientPhone: string | null;
  serviceName: string;
  /** Translated, in week order: "Mon, Tue". */
  days: string[];
  /** Translated: "Morning". */
  times: string[];
  notes: string | null;
  /** "2 days ago" */
  received: string;
  /** Shown when it differs from the expert's: "Europe/Lisbon". */
  clientTimezone: string | null;
};

type Mode = { kind: 'reply' | 'decline'; request: BookingRequestView } | null;

/**
 * Clients who asked for a time. The expert picks a time (Eleva emails the
 * client a private link to book and pay it) or says no time works now.
 */
export function BookingRequestsCard({
  requests,
  timeZone,
}: {
  requests: BookingRequestView[];
  /** The expert's schedule timezone: offered times are in it. */
  timeZone: string;
}) {
  const t = useTranslations('app.dashboard.requests');
  const router = useRouter();
  const [mode, setMode] = React.useState<Mode>(null);
  const [date, setDate] = React.useState('');
  const [time, setTime] = React.useState('10:00');
  const [message, setMessage] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  const open = (next: Mode) => {
    setMode(next);
    setDate('');
    setTime('10:00');
    setMessage('');
  };

  const submit = async () => {
    if (!mode) return;
    setBusy(true);
    try {
      if (mode.kind === 'reply') {
        // In the expert's schedule timezone, whatever the laptop's is.
        const start = date && time ? fromZonedTime(`${date}T${time}:00`, timeZone) : new Date(NaN);
        if (!date || !time || Number.isNaN(start.getTime())) {
          toast.error(t('errors.chooseTime'));
          return;
        }
        const result = await replyToBookingRequest({
          requestId: mode.request.id,
          startTime: start.toISOString(),
          message: message.trim() || undefined,
        });
        if (!result.ok) {
          toast.error(t(`errors.${result.error}`));
          return;
        }
        if (result.emailed) {
          toast.success(t('replied', { name: mode.request.clientName }));
        } else {
          // The link exists; the email didn't go out. Let the expert send it.
          if (result.link) await navigator.clipboard.writeText(result.link).catch(() => {});
          toast.warning(t('emailFailed'), { description: result.link, duration: 15000 });
        }
      } else {
        const result = await declineBookingRequest({
          requestId: mode.request.id,
          message: message.trim() || undefined,
        });
        if (!result.ok) {
          toast.error(t(`errors.${result.error}`));
          return;
        }
        toast.success(t('declined', { name: mode.request.clientName }));
      }
      setMode(null);
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  if (requests.length === 0) return null;

  return (
    <section
      id="booking-requests"
      aria-labelledby="booking-requests-title"
      className="scroll-mt-24 space-y-3"
    >
      <SectionHeading
        id="booking-requests-title"
        title={t('title')}
        description={t('description')}
        actions={<StatusBadge tone="warning">{t('count', { count: requests.length })}</StatusBadge>}
      />
      <Panel variant="list">
        {requests.map((request) => (
          <div
            key={request.id}
            className="flex flex-col gap-4 px-4 py-4 sm:flex-row sm:items-start sm:justify-between"
          >
            <div className="min-w-0 space-y-1.5 text-sm">
              <p>
                <span className="font-medium text-eleva-neutral-900">{request.clientName}</span>
                <span className="text-eleva-neutral-900/60">
                  {' · '}
                  {request.serviceName} · {request.received}
                </span>
              </p>
              {(request.days.length > 0 || request.times.length > 0) && (
                <p className="text-eleva-neutral-900">
                  {[request.days.join(', '), request.times.join(', ')].filter(Boolean).join(' · ')}
                  {request.clientTimezone && (
                    <span className="text-eleva-neutral-900/60"> ({request.clientTimezone})</span>
                  )}
                </p>
              )}
              {request.notes && (
                <p className="whitespace-pre-line text-eleva-neutral-900/70">“{request.notes}”</p>
              )}
              <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-eleva-neutral-900/60">
                <a
                  href={`mailto:${request.clientEmail}`}
                  className="inline-flex items-center gap-1 hover:underline"
                >
                  <Mail className="size-3" aria-hidden />
                  {request.clientEmail}
                </a>
                {request.clientPhone && (
                  <a
                    href={`tel:${request.clientPhone}`}
                    className="inline-flex items-center gap-1 hover:underline"
                  >
                    <Phone className="size-3" aria-hidden />
                    {request.clientPhone}
                  </a>
                )}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button size="sm" onClick={() => open({ kind: 'reply', request })}>
                {t('reply')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => open({ kind: 'decline', request })}>
                {t('decline')}
              </Button>
            </div>
          </div>
        ))}
      </Panel>

      <Dialog open={mode !== null} onOpenChange={(next) => !next && !busy && setMode(null)}>
        <DialogContent className="sm:max-w-md">
          {mode && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {t(mode.kind === 'reply' ? 'replyTitle' : 'declineTitle', {
                    name: mode.request.clientName,
                  })}
                </DialogTitle>
                <DialogDescription>
                  {t(mode.kind === 'reply' ? 'replyDescription' : 'declineDescription', {
                    name: mode.request.clientName,
                    service: mode.request.serviceName,
                  })}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                {mode.kind === 'reply' && (
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="request-reply-date">{t('date')}</Label>
                      <Input
                        id="request-reply-date"
                        type="date"
                        value={date}
                        min={formatInTimeZone(new Date(), timeZone, 'yyyy-MM-dd')}
                        onChange={(e) => setDate(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="request-reply-time">{t('time', { timeZone })}</Label>
                      <Input
                        id="request-reply-time"
                        type="time"
                        step={300}
                        value={time}
                        onChange={(e) => setTime(e.target.value)}
                      />
                    </div>
                  </div>
                )}
                <div className="space-y-1.5">
                  <Label htmlFor="request-reply-message">
                    {t('message')}{' '}
                    <span className="font-normal text-eleva-neutral-900/50">{t('optional')}</span>
                  </Label>
                  <Textarea
                    id="request-reply-message"
                    rows={3}
                    maxLength={1000}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                  />
                </div>
              </div>
              <DialogFooter>
                <Button variant="ghost" onClick={() => setMode(null)} disabled={busy}>
                  {t('cancel')}
                </Button>
                <Button onClick={submit} loading={busy}>
                  {t(mode.kind === 'reply' ? 'sendLink' : 'sendDecline')}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
