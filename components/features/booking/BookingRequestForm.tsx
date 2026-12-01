'use client';

import { readBookingDraft } from '@/components/features/booking/booking-draft';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  BOOKING_REQUEST_DAYS,
  BOOKING_REQUEST_TIMES,
  type BookingRequestDay,
  type BookingRequestTime,
} from '@/lib/booking-requests';
import { cn } from '@/lib/utils';
import { CheckCircle2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import React from 'react';

type BookingRequestFormProps = {
  eventId: string;
  expertName: string;
  className?: string;
};

/** Monday-first weekday names in the visitor's language ("Mon", "Tue", …). */
function useWeekdayNames(locale: string) {
  return React.useMemo(() => {
    const format = new Intl.DateTimeFormat(locale === 'br' ? 'pt-BR' : locale, {
      weekday: 'short',
    });
    // 2024-01-01 was a Monday.
    return BOOKING_REQUEST_DAYS.map((_, index) =>
      format.format(new Date(Date.UTC(2024, 0, 1 + index, 12))),
    );
  }, [locale]);
}

function Chip({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        'rounded-full border px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-eleva-primary/40',
        selected
          ? 'border-eleva-primary bg-eleva-primary text-white'
          : 'border-eleva-neutral-200 bg-white text-eleva-neutral-900 hover:border-eleva-primary/50',
      )}
    >
      {children}
    </button>
  );
}

/**
 * "Ask for a time": when no open time suits the client (or there are none),
 * they tell the expert which days and times of day work for them. The expert
 * replies by email with a private link to book a time. Nothing is reserved.
 */
export function BookingRequestForm({ eventId, expertName, className }: BookingRequestFormProps) {
  const t = useTranslations('BookingRequest');
  const locale = useLocale();
  const weekdays = useWeekdayNames(locale);
  const [days, setDays] = React.useState<BookingRequestDay[]>([]);
  const [times, setTimes] = React.useState<BookingRequestTime[]>([]);
  const [name, setName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [status, setStatus] = React.useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = React.useState<string | null>(null);

  // Same details the booking form keeps in this tab, if any.
  React.useEffect(() => {
    const draft = readBookingDraft(eventId);
    if (draft?.guestName) setName((current) => current || draft.guestName || '');
    if (draft?.guestEmail) setEmail((current) => current || draft.guestEmail || '');
    if (draft?.guestPhone) setPhone((current) => current || draft.guestPhone || '');
  }, [eventId]);

  const toggle = <T,>(list: T[], value: T) =>
    list.includes(value) ? list.filter((item) => item !== value) : [...list, value];

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (days.length === 0 && times.length === 0 && !notes.trim()) {
      setError(t('errors.preferences'));
      return;
    }
    setStatus('sending');
    try {
      const response = await fetch('/api/booking-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId,
          name,
          email,
          phone,
          notes,
          preferredDays: BOOKING_REQUEST_DAYS.filter((day) => days.includes(day)),
          preferredTimes: BOOKING_REQUEST_TIMES.filter((time) => times.includes(time)),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          locale,
        }),
      });
      if (!response.ok) {
        setError(response.status === 429 ? t('errors.rateLimited') : t('errors.failed'));
        setStatus('idle');
        return;
      }
      setStatus('sent');
    } catch {
      setError(t('errors.failed'));
      setStatus('idle');
    }
  };

  if (status === 'sent') {
    return (
      <div className={cn('text-center', className)} role="status">
        <CheckCircle2 className="mx-auto size-8 text-eleva-success" aria-hidden />
        <p className="mt-3 font-medium text-eleva-neutral-900">{t('sent.title')}</p>
        <p className="mt-1 text-sm text-eleva-neutral-900/70">
          {t('sent.description', { expert: expertName, email })}
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className={cn('space-y-5 text-left', className)} noValidate={false}>
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-eleva-neutral-900">{t('days')}</legend>
        <div className="flex flex-wrap gap-2">
          {BOOKING_REQUEST_DAYS.map((day, index) => (
            <Chip
              key={day}
              selected={days.includes(day)}
              onClick={() => setDays((current) => toggle(current, day))}
            >
              {weekdays[index]}
            </Chip>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-2 text-sm font-medium text-eleva-neutral-900">{t('times')}</legend>
        <div className="flex flex-wrap gap-2">
          {BOOKING_REQUEST_TIMES.map((time) => (
            <Chip
              key={time}
              selected={times.includes(time)}
              onClick={() => setTimes((current) => toggle(current, time))}
            >
              {t(`timeOptions.${time}`)}
            </Chip>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="request-name">{t('name')}</Label>
          <Input
            id="request-name"
            required
            maxLength={100}
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="request-email">{t('email')}</Label>
          <Input
            id="request-email"
            type="email"
            required
            maxLength={120}
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="request-phone">
          {t('phone')}{' '}
          <span className="font-normal text-eleva-neutral-900/50">{t('optional')}</span>
        </Label>
        <Input
          id="request-phone"
          type="tel"
          maxLength={30}
          autoComplete="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="request-notes">
          {t('notes')}{' '}
          <span className="font-normal text-eleva-neutral-900/50">{t('optional')}</span>
        </Label>
        <Textarea
          id="request-notes"
          rows={3}
          maxLength={1000}
          placeholder={t('notesPlaceholder')}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>

      {error && (
        <p className="text-sm text-eleva-danger" role="alert">
          {error}
        </p>
      )}

      <div className="space-y-2">
        <Button type="submit" className="w-full" loading={status === 'sending'}>
          {t('submit')}
        </Button>
        <p className="text-center text-xs text-eleva-neutral-900/60">
          {t('fineprint', { expert: expertName })}
        </p>
      </div>
    </form>
  );
}

/** "None of these times work?" link under the booking calendar. */
export function BookingRequestDialog({
  eventId,
  expertName,
}: Omit<BookingRequestFormProps, 'className'>) {
  const t = useTranslations('BookingRequest');
  return (
    <Dialog>
      <div className="mt-6 text-center text-sm text-eleva-neutral-900/70">
        {t('noneWork')}{' '}
        <DialogTrigger asChild>
          <button
            type="button"
            className="font-medium text-eleva-primary underline underline-offset-4 hover:text-eleva-primary/80"
          >
            {t('askLink', { expert: expertName })}
          </button>
        </DialogTrigger>
      </div>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('dialogTitle', { expert: expertName })}</DialogTitle>
          <DialogDescription>{t('dialogDescription', { expert: expertName })}</DialogDescription>
        </DialogHeader>
        <BookingRequestForm eventId={eventId} expertName={expertName} />
      </DialogContent>
    </Dialog>
  );
}
