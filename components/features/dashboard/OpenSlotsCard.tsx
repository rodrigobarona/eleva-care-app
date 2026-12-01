'use client';

import { Panel } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { CalendarX2, Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import React from 'react';
import { toast } from 'sonner';

export type OpenSlotsView = {
  serviceName: string;
  /** Days with openings, soonest first (at most a few). */
  days: Array<{
    label: string;
    slots: Array<{ iso: string; label: string; fullLabel: string; url: string }>;
    more: number;
  }>;
  /** Days with at least one opening out of the window. */
  openDays: number;
  windowDays: number;
  /** When the week is full: "Tue, Dec 15". */
  nextOpening: string | null;
};

/**
 * The next free times for the main service. Each time copies a link that
 * opens the booking page on that time, ready to book, to send to a client.
 */
export function OpenSlotsCard({ view }: { view: OpenSlotsView }) {
  const t = useTranslations('app.dashboard.openSlots');
  const [copiedIso, setCopiedIso] = React.useState<string | null>(null);

  const copy = (slot: OpenSlotsView['days'][number]['slots'][number]) => {
    navigator.clipboard
      .writeText(slot.url)
      .then(() => {
        setCopiedIso(slot.iso);
        toast.success(t('copied', { time: slot.fullLabel }));
        setTimeout(() => setCopiedIso((current) => (current === slot.iso ? null : current)), 2000);
      })
      .catch(() => toast.error(t('copyFailed')));
  };

  if (view.days.length === 0) {
    return (
      <Panel className="flex items-start gap-3 sm:p-5">
        <CalendarX2 className="mt-0.5 size-4 shrink-0 text-eleva-neutral-900/50" aria-hidden />
        <p className="text-sm text-eleva-neutral-900/70">
          {view.nextOpening
            ? t('fullyBooked', { days: view.windowDays, date: view.nextOpening })
            : t('none')}
        </p>
      </Panel>
    );
  }

  return (
    <Panel className="space-y-4 sm:p-5">
      <div>
        <p className="text-sm font-medium text-eleva-neutral-900">{view.serviceName}</p>
        <p className="text-xs text-eleva-neutral-900/60">
          {t('openDays', { open: view.openDays, days: view.windowDays })}
        </p>
      </div>
      <ul className="space-y-3">
        {view.days.map((day) => (
          <li key={day.label}>
            <p className="mb-1.5 text-xs font-medium text-eleva-neutral-900/70">{day.label}</p>
            <div className="flex flex-wrap gap-1.5">
              {day.slots.map((slot) => {
                const copied = copiedIso === slot.iso;
                return (
                  <Button
                    key={slot.iso}
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => copy(slot)}
                    aria-label={t('copyLabel', { time: slot.fullLabel })}
                    className={cn(
                      'h-8 px-2.5 tabular-nums',
                      copied && 'border-eleva-success/40 text-eleva-success',
                    )}
                  >
                    {copied && <Check aria-hidden />}
                    {slot.label}
                  </Button>
                );
              })}
              {day.more > 0 && (
                <span className="self-center px-1 text-xs text-eleva-neutral-900/50">
                  {t('more', { count: day.more })}
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
      <p className="text-xs text-eleva-neutral-900/50">{t('hint')}</p>
    </Panel>
  );
}
