'use client';

import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Link } from '@/lib/i18n/navigation';
import { getIntlLocale } from '@/lib/i18n/utils';
import { useLocale, useTranslations } from 'next-intl';
import React from 'react';

interface NextAvailableTimeClientProps {
  date: Date | string | null;
  eventName: string;
  eventSlug: string;
  username: string;
}

const noopSubscribe = () => () => {};

/**
 * The visitor's IANA time zone. `null` while server rendering: the server runs
 * in UTC, so formatting there would show (and hydrate) the wrong time.
 */
function useVisitorTimeZone(): string | null {
  return React.useSyncExternalStore(
    noopSubscribe,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    () => null,
  );
}

/** Calendar date (yyyy-MM-dd) of an instant in a time zone. */
function dateKeyInTimeZone(date: Date, timeZone: string): string {
  // en-CA formats dates as yyyy-MM-dd.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/** Whole calendar days between two yyyy-MM-dd keys. */
function daysBetween(fromKey: string, toKey: string): number {
  return Math.round((Date.parse(toKey) - Date.parse(fromKey)) / 86_400_000);
}

function NextAvailableTimeClient({ date, eventSlug, username }: NextAvailableTimeClientProps) {
  const t = useTranslations('BookingPage');
  const intlLocale = getIntlLocale(useLocale());
  const timeZone = useVisitorTimeZone();

  const parsedDate = React.useMemo(() => {
    if (!date) return null;
    const instance = typeof date === 'string' ? new Date(date) : date;
    return Number.isNaN(instance.getTime()) ? null : instance;
  }, [date]);

  const labels = React.useMemo(() => {
    if (!parsedDate || !timeZone) return null;

    const time = new Intl.DateTimeFormat(intlLocale, {
      timeZone,
      hour: 'numeric',
      minute: '2-digit',
    }).format(parsedDate);
    const dayOffset = daysBetween(
      dateKeyInTimeZone(new Date(), timeZone),
      dateKeyInTimeZone(parsedDate, timeZone),
    );

    let short: string;
    if (dayOffset === 0) short = t('nextAvailable.today', { time });
    else if (dayOffset === 1) short = t('nextAvailable.tomorrow', { time });
    else {
      short = new Intl.DateTimeFormat(intlLocale, {
        timeZone,
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
      }).format(parsedDate);
    }

    const full = new Intl.DateTimeFormat(intlLocale, {
      timeZone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(parsedDate);

    return {
      short,
      tooltip: t('nextAvailable.tooltip', { datetime: full }),
      // The booking form reads `d` as a calendar date in the visitor's zone.
      dateParam: dateKeyInTimeZone(parsedDate, timeZone),
    };
  }, [parsedDate, timeZone, intlLocale, t]);

  if (!parsedDate) {
    return <div className="mb-6 text-sm text-muted-foreground">{t('nextAvailable.none')}</div>;
  }

  return (
    <div className="mb-6 flex flex-wrap items-center gap-x-1 text-sm text-muted-foreground">
      <span>{t('nextAvailable.label')} —</span>
      {labels ? (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Link
                href={{
                  pathname: '/[username]/[eventSlug]',
                  params: { username, eventSlug },
                  query: { d: labels.dateParam, t: parsedDate.toISOString(), s: '2' },
                }}
                className="hover:underline"
              >
                {labels.short}
              </Link>
            </TooltipTrigger>
            <TooltipContent>{labels.tooltip}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ) : (
        <Skeleton className="inline-block h-4 w-28" />
      )}
    </div>
  );
}

export default NextAvailableTimeClient;
