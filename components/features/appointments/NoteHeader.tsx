'use client';

import { Button } from '@/components/ui/button';
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { getIntlLocale } from '@/lib/i18n/utils';
import { CloudOff, Loader2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import React from 'react';

export type NoteSubject = {
  guestName: string;
  guestEmail: string;
  appointmentDate: Date;
  /** Timezone for the session date; the browser's when omitted. */
  timeZone?: string;
};

/** Dates in the session-notes dialog, in the app locale. */
export function useNoteDates(timeZone?: string) {
  const intlLocale = getIntlLocale(useLocale());
  return React.useMemo(() => {
    const sessionDay = new Intl.DateTimeFormat(intlLocale, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone,
    });
    // Save times are the expert's own clock: the browser's timezone.
    const time = new Intl.DateTimeFormat(intlLocale, { hour: '2-digit', minute: '2-digit' });
    const dayTime = new Intl.DateTimeFormat(intlLocale, {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
    const full = new Intl.DateTimeFormat(intlLocale, { dateStyle: 'long', timeStyle: 'short' });
    const isToday = (date: Date) => date.toDateString() === new Date().toDateString();
    return {
      sessionDay: (date: Date) => sessionDay.format(date),
      /** "10:32" today, "3 Dec, 10:32" otherwise. */
      savedAt: (date: Date) => (isToday(date) ? time : dayTime).format(date),
      dayTime: (date: Date) => dayTime.format(date),
      /** "6 December 2026, 10:32", for printouts. */
      full: (date: Date) => full.format(date),
    };
  }, [intlLocale, timeZone]);
}

/** Title row of the session-notes dialog. */
export function NoteHeader({
  guestName,
  guestEmail,
  appointmentDate,
  timeZone,
  status,
}: NoteSubject & { status: React.ReactNode }) {
  const t = useTranslations('app.bookings.notes');
  const dates = useNoteDates(timeZone);

  return (
    <DialogHeader className="flex-none space-y-0 border-b border-eleva-neutral-200 py-3 pl-4 pr-12 text-left sm:pl-6">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <DialogTitle className="truncate text-base">
            {t('title', { name: guestName })}
          </DialogTitle>
          <DialogDescription className="truncate text-xs">
            {t('subtitle', { date: dates.sessionDay(appointmentDate), email: guestEmail })}
          </DialogDescription>
        </div>
        {status}
      </div>
    </DialogHeader>
  );
}

/** The note's subject, for the loading screen shown while the editor's code loads. */
export const NoteSubjectContext = React.createContext<NoteSubject | null>(null);

/** Body of the dialog while the note opens, or when it couldn't be opened. */
export function NoteStatusScreen({
  status,
  onRetry,
}: {
  status: 'loading' | 'error';
  onRetry?: () => void;
}) {
  const t = useTranslations('app.bookings.notes');
  const tCommon = useTranslations('app.common');

  return (
    <div
      className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
      role={status === 'error' ? 'alert' : 'status'}
    >
      {status === 'loading' ? (
        <>
          <Loader2 className="size-5 animate-spin text-eleva-neutral-900/50" aria-hidden />
          <p className="text-sm text-eleva-neutral-900/70">{t('opening')}</p>
        </>
      ) : (
        <>
          <CloudOff className="size-6 text-eleva-neutral-900/50" aria-hidden />
          <p className="text-sm text-eleva-neutral-900/70">{t('loadError')}</p>
          {onRetry ? (
            <Button variant="outline" size="sm" onClick={onRetry}>
              {tCommon('tryAgain')}
            </Button>
          ) : null}
        </>
      )}
    </div>
  );
}
