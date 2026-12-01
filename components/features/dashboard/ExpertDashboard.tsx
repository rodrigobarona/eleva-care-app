import { RecordDialog } from '@/components/features/appointments/RecordDialog';
import { EmptyState, Panel, SectionHeading, StatusBadge } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { ArrowRight, Video } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

import type { DashboardTranslator } from './dashboard-view';

/* ---------- Agenda ---------- */

export type AgendaItemView = {
  id: string;
  kind: 'session' | 'reservation';
  startTime: Date;
  /** "10:00 AM" and "10:50 AM". */
  startLabel: string;
  endLabel: string;
  /** Today only: where the session is relative to now. */
  state: 'done' | 'now' | 'next' | 'later';
  /** "in 25 min", "in 2 h". */
  startsIn: string | null;
  serviceName: string;
  clientName: string;
  clientEmail: string;
  clientHref: string;
  meetingUrl: string | null;
  /** Shown as a badge when not simply paid. */
  note: string | null;
};

export type AgendaView = {
  /** The expert's timezone, for the notes dialog's date. */
  timeZone?: string;
  today: AgendaItemView[];
  upcomingDays: Array<{ label: string; items: AgendaItemView[] }>;
  later: (AgendaItemView & { dayLabel: string }) | null;
};

/** A dashboard column: serif heading with a link on the right, then a panel. */
export function DashboardSection({
  id,
  title,
  description,
  link,
  className,
  children,
}: {
  id: string;
  title: ReactNode;
  description?: ReactNode;
  link: { href: string; label: string };
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className={cn('min-w-0 space-y-3', className)}>
      <SectionHeading
        id={id}
        title={title}
        description={description}
        actions={
          <Button
            variant="ghost"
            size="sm"
            asChild
            className="-mr-2 text-eleva-neutral-900/60 hover:text-eleva-neutral-900"
          >
            <Link href={link.href}>
              {link.label}
              <ArrowRight aria-hidden />
            </Link>
          </Button>
        }
      />
      {children}
    </section>
  );
}

/*
 * Server components: text comes from the page's translator (the private app's
 * locale is read from its cookie there, not from the request).
 */

function AgendaToday({
  item,
  timeZone,
  t,
}: {
  item: AgendaItemView;
  timeZone?: string;
  t: DashboardTranslator;
}) {
  const done = item.state === 'done';
  const live = item.state === 'now' || item.state === 'next';
  return (
    <li
      className={cn(
        'flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between',
        live && 'bg-eleva-primary/5',
      )}
    >
      <div className="flex min-w-0 gap-4">
        <div
          className={cn(
            'w-24 shrink-0 tabular-nums sm:w-32',
            done ? 'text-eleva-neutral-900/50' : 'text-eleva-neutral-900',
          )}
        >
          <p className="font-medium">{item.startLabel}</p>
          {item.state === 'now' ? (
            <p className="text-xs font-medium text-eleva-primary">
              {t('agenda.nowUntil', { time: item.endLabel })}
            </p>
          ) : item.state === 'next' && item.startsIn ? (
            <p className="text-xs font-medium text-eleva-primary">{item.startsIn}</p>
          ) : (
            <p className="text-xs text-eleva-neutral-900/60">
              {done ? t('agenda.done') : t('agenda.until', { time: item.endLabel })}
            </p>
          )}
        </div>
        <div className="min-w-0">
          <Link
            href={item.clientHref}
            className={cn(
              'block truncate font-medium underline-offset-4 hover:underline',
              done ? 'text-eleva-neutral-900/50' : 'text-eleva-neutral-900',
            )}
          >
            {item.clientName}
          </Link>
          <p className="truncate text-sm text-eleva-neutral-900/60">{item.serviceName}</p>
          {item.note && (
            <StatusBadge tone="warning" className="mt-1">
              {item.note}
            </StatusBadge>
          )}
        </div>
      </div>
      {item.kind === 'session' && (
        <div className="flex shrink-0 gap-2">
          {!done && item.meetingUrl && (
            <Button size="sm" asChild>
              <a href={item.meetingUrl} target="_blank" rel="noopener noreferrer">
                <Video aria-hidden />
                {t('agenda.join')}
              </a>
            </Button>
          )}
          <RecordDialog
            meetingId={item.id}
            guestName={item.clientName}
            guestEmail={item.clientEmail}
            appointmentDate={item.startTime}
            timeZone={timeZone}
          />
        </div>
      )}
    </li>
  );
}

function AgendaRow({
  item,
  dayLabel,
  t,
}: {
  item: AgendaItemView;
  dayLabel?: string;
  t: DashboardTranslator;
}) {
  return (
    <li>
      <Link
        href={item.clientHref}
        className="flex items-center gap-4 px-4 py-2.5 text-sm transition-colors hover:bg-eleva-neutral-50"
      >
        <span className="w-20 shrink-0 tabular-nums text-eleva-neutral-900/60 sm:w-32">
          {dayLabel
            ? t('agenda.dayTime', { day: dayLabel, time: item.startLabel })
            : item.startLabel}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate">
            <span className="font-medium text-eleva-neutral-900">{item.clientName}</span>
            <span className="text-eleva-neutral-900/60"> · {item.serviceName}</span>
          </span>
          {item.note && (
            <span className="block text-xs text-eleva-warning sm:hidden">{item.note}</span>
          )}
        </span>
        {item.note && (
          <StatusBadge tone="warning" className="hidden sm:inline-flex">
            {item.note}
          </StatusBadge>
        )}
      </Link>
    </li>
  );
}

/** Sub-heading inside the agenda panel ("Next 7 days", a day name). */
function AgendaGroupHeading({ children }: { children: ReactNode }) {
  return (
    <h3 className="px-4 pb-1 pt-3 text-xs font-medium uppercase tracking-wide text-eleva-neutral-900/60">
      {children}
    </h3>
  );
}

export function AgendaCard({
  agenda,
  todayHeading,
  t,
}: {
  agenda: AgendaView;
  todayHeading: string;
  t: DashboardTranslator;
}) {
  const total = agenda.today.length;
  const remaining = agenda.today.filter((item) => item.state !== 'done').length;
  const nothingBooked = total === 0 && agenda.upcomingDays.length === 0 && !agenda.later;

  const summary =
    total === 0
      ? todayHeading
      : `${todayHeading} · ${
          remaining && remaining < total
            ? t('agenda.countRemaining', { total, remaining })
            : t('agenda.count', { total })
        }`;

  return (
    <DashboardSection
      id="dashboard-today"
      title={t('agenda.title')}
      description={summary}
      link={{ href: '/appointments', label: t('agenda.allBookings') }}
      className="lg:col-span-2"
    >
      <Panel variant="list" className="overflow-hidden">
        {total === 0 ? (
          <EmptyState
            variant="inline"
            title={t('agenda.noSessionsToday')}
            description={nothingBooked ? t('agenda.nothingBooked') : undefined}
          />
        ) : (
          <ol className="divide-y divide-eleva-neutral-200">
            {agenda.today.map((item) => (
              <AgendaToday key={item.id} item={item} timeZone={agenda.timeZone} t={t} />
            ))}
          </ol>
        )}

        {agenda.upcomingDays.length > 0 && (
          <div className="pb-2">
            <AgendaGroupHeading>{t('agenda.nextDays')}</AgendaGroupHeading>
            {agenda.upcomingDays.map((day) => (
              <div key={day.label}>
                <p className="px-4 pt-2 text-xs font-medium text-eleva-neutral-900">{day.label}</p>
                <ul>
                  {day.items.map((item) => (
                    <AgendaRow key={item.id} item={item} t={t} />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}

        {agenda.later && (
          <div className="pb-2">
            <AgendaGroupHeading>{t('agenda.nextSession')}</AgendaGroupHeading>
            <ul>
              <AgendaRow item={agenda.later} dayLabel={agenda.later.dayLabel} t={t} />
            </ul>
          </div>
        )}
      </Panel>
    </DashboardSection>
  );
}

/* ---------- This month ---------- */

export type MonthView = {
  monthName: string;
  youEarned: string;
  sessions: number;
  packSales: number;
  /** Last month's total, for reference ("November: €230.00"). */
  previousLabel: string | null;
  onItsWay: string | null;
  nextPayout: { amount: string; when: string } | null;
};

function Line({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <dt className="text-eleva-neutral-900/60">{label}</dt>
      <dd className="text-right font-medium tabular-nums text-eleva-neutral-900">{value}</dd>
    </div>
  );
}

export function MonthCard({ month, t }: { month: MonthView; t: DashboardTranslator }) {
  return (
    <DashboardSection
      id="dashboard-month"
      title={month.monthName}
      link={{ href: '/dashboard/earnings', label: t('month.earnings') }}
    >
      <Panel className="space-y-4 sm:p-5">
        <div>
          <p className="text-xs font-medium text-eleva-neutral-900/60">{t('month.youEarned')}</p>
          <p className="text-3xl font-semibold tabular-nums tracking-tight text-eleva-neutral-900">
            {month.youEarned}
          </p>
          {month.previousLabel && (
            <p className="mt-0.5 text-xs text-eleva-neutral-900/60">{month.previousLabel}</p>
          )}
        </div>
        <dl className="space-y-1.5 border-t border-eleva-neutral-200 pt-3">
          <Line label={t('month.sessions')} value={month.sessions} />
          {month.packSales > 0 && <Line label={t('month.packSales')} value={month.packSales} />}
          {month.onItsWay && <Line label={t('month.notInBank')} value={month.onItsWay} />}
        </dl>
        <div className="rounded-md bg-eleva-primary/5 px-3 py-2.5 text-sm">
          {month.nextPayout ? (
            <>
              <p className="text-xs text-eleva-neutral-900/60">{t('month.nextPayout')}</p>
              <p className="font-medium text-eleva-neutral-900">
                {month.nextPayout.amount}{' '}
                <span className="font-normal text-eleva-neutral-900/60">
                  · {month.nextPayout.when}
                </span>
              </p>
            </>
          ) : (
            <p className="text-eleva-neutral-900/60">{t('month.noPayout')}</p>
          )}
        </div>
      </Panel>
    </DashboardSection>
  );
}

/* ---------- Loading ---------- */

function SectionHeadingSkeleton({ withDescription }: { withDescription?: boolean }) {
  return (
    <div className="flex items-end justify-between gap-4" aria-hidden>
      <div className="space-y-2">
        <Skeleton className="h-6 w-28" />
        {withDescription ? <Skeleton className="h-4 w-56 max-w-full" /> : null}
      </div>
      <Skeleton className="h-4 w-20" />
    </div>
  );
}

export function AgendaCardSkeleton() {
  return (
    <div className="min-w-0 space-y-3 lg:col-span-2" aria-hidden>
      <SectionHeadingSkeleton withDescription />
      <div className="divide-y divide-eleva-neutral-200 rounded-lg border border-eleva-neutral-200">
        {[0, 1, 2].map((row) => (
          <div key={row} className="flex items-center gap-4 px-4 py-3">
            <div className="w-24 space-y-1.5 sm:w-32">
              <Skeleton className="h-4 w-16" />
              <Skeleton className="h-3 w-20" />
            </div>
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="h-3 w-1/2" />
            </div>
            <Skeleton className="h-8 w-20" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Open slots card while it loads (Google Calendar is read live). */
export function OpenSlotsCardSkeleton() {
  return (
    <div className="min-w-0 space-y-3" aria-hidden>
      <SectionHeadingSkeleton />
      <div className="space-y-3 rounded-lg border border-eleva-neutral-200 p-4 sm:p-5">
        <Skeleton className="h-4 w-40" />
        {[0, 1].map((row) => (
          <div key={row} className="space-y-1.5">
            <Skeleton className="h-3 w-20" />
            <div className="flex gap-1.5">
              <Skeleton className="h-8 w-14" />
              <Skeleton className="h-8 w-14" />
              <Skeleton className="h-8 w-14" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function MonthCardSkeleton() {
  return (
    <div className="min-w-0 space-y-3" aria-hidden>
      <SectionHeadingSkeleton />
      <div className="space-y-4 rounded-lg border border-eleva-neutral-200 p-4 sm:p-5">
        <div className="space-y-2">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-9 w-32" />
          <Skeleton className="h-3 w-28" />
        </div>
        <div className="space-y-2 border-t border-eleva-neutral-200 pt-3">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-full" />
        </div>
        <Skeleton className="h-12 w-full" />
      </div>
    </div>
  );
}
