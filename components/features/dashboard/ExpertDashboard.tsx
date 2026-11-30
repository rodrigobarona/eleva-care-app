import { RecordDialog } from '@/components/features/appointments/RecordDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { ArrowRight, CalendarDays, Video } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { type DashboardBookingLinks, DashboardQuickActions } from './DashboardQuickActions';

/* ---------- Greeting ---------- */

export function DashboardGreeting({
  greeting,
  todayLabel,
  links,
}: {
  greeting: string;
  todayLabel: string;
  links: DashboardBookingLinks | null;
}) {
  return (
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{greeting}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{todayLabel}</p>
      </div>
      {links && <DashboardQuickActions links={links} />}
    </header>
  );
}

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
  today: AgendaItemView[];
  upcomingDays: Array<{ label: string; items: AgendaItemView[] }>;
  later: (AgendaItemView & { dayLabel: string }) | null;
};

function AgendaToday({ item }: { item: AgendaItemView }) {
  const done = item.state === 'done';
  const live = item.state === 'now' || item.state === 'next';
  return (
    <li
      className={cn(
        'flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between',
        live && '-mx-3 rounded-lg bg-eleva-primary/5 px-3',
      )}
    >
      <div className="flex min-w-0 gap-4">
        <div className={cn('w-24 shrink-0 tabular-nums sm:w-32', done && 'text-muted-foreground')}>
          <p className="font-medium">{item.startLabel}</p>
          {item.state === 'now' ? (
            <p className="text-xs font-medium text-eleva-primary">Now, until {item.endLabel}</p>
          ) : item.state === 'next' && item.startsIn ? (
            <p className="text-xs font-medium text-eleva-primary">{item.startsIn}</p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {done ? 'Done' : `until ${item.endLabel}`}
            </p>
          )}
        </div>
        <div className="min-w-0">
          <Link
            href={item.clientHref}
            className={cn(
              'block truncate font-medium underline-offset-4 hover:underline',
              done && 'text-muted-foreground',
            )}
          >
            {item.clientName}
          </Link>
          <p className="truncate text-sm text-muted-foreground">{item.serviceName}</p>
          {item.note && (
            <Badge variant="outline" className="mt-1 bg-orange-50 font-normal text-orange-700">
              {item.note}
            </Badge>
          )}
        </div>
      </div>
      {item.kind === 'session' && (
        <div className="flex shrink-0 gap-2">
          {!done && item.meetingUrl && (
            <Button size="sm" asChild>
              <a href={item.meetingUrl} target="_blank" rel="noopener noreferrer">
                <Video className="mr-2 h-4 w-4" />
                Join
              </a>
            </Button>
          )}
          <RecordDialog
            meetingId={item.id}
            guestName={item.clientName}
            guestEmail={item.clientEmail}
            appointmentDate={item.startTime}
          />
        </div>
      )}
    </li>
  );
}

function AgendaRow({ item, dayLabel }: { item: AgendaItemView; dayLabel?: string }) {
  return (
    <li>
      <Link
        href={item.clientHref}
        className="-mx-2 flex items-center gap-4 rounded-md px-2 py-2 text-sm hover:bg-muted/60"
      >
        <span className="w-20 shrink-0 tabular-nums text-muted-foreground sm:w-32">
          {dayLabel ? `${dayLabel}, ` : ''}
          {item.startLabel}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate">
            <span className="font-medium">{item.clientName}</span>
            <span className="text-muted-foreground"> · {item.serviceName}</span>
          </span>
          {item.note && (
            <span className="block text-xs text-orange-700 sm:hidden">{item.note}</span>
          )}
        </span>
        {item.note && (
          <Badge
            variant="outline"
            className="hidden shrink-0 bg-orange-50 font-normal text-orange-700 sm:inline-flex"
          >
            {item.note}
          </Badge>
        )}
      </Link>
    </li>
  );
}

export function AgendaCard({ agenda, todayHeading }: { agenda: AgendaView; todayHeading: string }) {
  const remainingToday = agenda.today.filter((item) => item.state !== 'done').length;

  return (
    <Card className="min-w-0 lg:col-span-2">
      <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-2">
        <div>
          <CardTitle className="text-base">Today</CardTitle>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {todayHeading}
            {agenda.today.length > 0 &&
              ` · ${agenda.today.length} ${agenda.today.length === 1 ? 'session' : 'sessions'}${
                remainingToday && remainingToday < agenda.today.length
                  ? `, ${remainingToday} to go`
                  : ''
              }`}
          </p>
        </div>
        <Button variant="ghost" size="sm" asChild className="-mr-2 text-muted-foreground">
          <Link href="/appointments">
            All bookings
            <ArrowRight className="ml-1 h-4 w-4" />
          </Link>
        </Button>
      </CardHeader>
      <CardContent className="space-y-5">
        {agenda.today.length === 0 ? (
          <div className="flex items-center gap-3 rounded-lg border border-dashed px-4 py-5 text-sm text-muted-foreground">
            <CalendarDays className="h-5 w-5 shrink-0" />
            No sessions today.
          </div>
        ) : (
          <ol className="divide-y">
            {agenda.today.map((item) => (
              <AgendaToday key={item.id} item={item} />
            ))}
          </ol>
        )}

        {agenda.upcomingDays.length > 0 && (
          <div className="space-y-3">
            <h3 className="text-sm font-medium text-muted-foreground">Next 7 days</h3>
            {agenda.upcomingDays.map((day) => (
              <div key={day.label}>
                <p className="mb-0.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {day.label}
                </p>
                <ul>
                  {day.items.map((item) => (
                    <AgendaRow key={item.id} item={item} />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}

        {agenda.later && (
          <div>
            <h3 className="mb-0.5 text-sm font-medium text-muted-foreground">Next session</h3>
            <ul>
              <AgendaRow item={agenda.later} dayLabel={agenda.later.dayLabel} />
            </ul>
          </div>
        )}

        {agenda.today.length === 0 && agenda.upcomingDays.length === 0 && !agenda.later && (
          <p className="text-sm text-muted-foreground">
            Nothing booked yet. Share your booking link, or send a private link for a specific time.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

/* ---------- This month ---------- */

export type MonthView = {
  monthName: string;
  youEarned: string;
  sessions: number;
  packSales: number;
  clientPaid: string;
  /** Last month's total, for reference ("November: €230.00"). */
  previousLabel: string | null;
  onItsWay: string | null;
  nextPayout: { amount: string; when: string } | null;
};

function Line({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium tabular-nums">{value}</span>
    </div>
  );
}

export function MonthCard({ month }: { month: MonthView }) {
  return (
    <Card className="min-w-0">
      <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-2">
        <CardTitle className="text-base">{month.monthName}</CardTitle>
        <Button variant="ghost" size="sm" asChild className="-mr-2 -mt-1 text-muted-foreground">
          <Link href="/dashboard/earnings">
            Earnings
            <ArrowRight className="ml-1 h-4 w-4" />
          </Link>
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <div>
          <p className="text-xs font-medium text-muted-foreground">You earned</p>
          <p className="text-3xl font-semibold tabular-nums tracking-tight">{month.youEarned}</p>
          {month.previousLabel && (
            <p className="mt-0.5 text-xs text-muted-foreground">{month.previousLabel}</p>
          )}
        </div>
        <div className="space-y-1.5 border-t pt-3">
          <Line label="Sessions" value={month.sessions} />
          {month.packSales > 0 && <Line label="Pack sales" value={month.packSales} />}
          <Line label="Clients paid" value={month.clientPaid} />
          {month.onItsWay && <Line label="Still to reach your bank" value={month.onItsWay} />}
        </div>
        <div className="rounded-lg bg-muted/50 px-3 py-2.5 text-sm">
          {month.nextPayout ? (
            <>
              <p className="text-xs text-muted-foreground">Next payout</p>
              <p className="font-medium">
                {month.nextPayout.amount}{' '}
                <span className="font-normal text-muted-foreground">· {month.nextPayout.when}</span>
              </p>
            </>
          ) : (
            <p className="text-muted-foreground">No payout on its way right now.</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

/* ---------- Loading ---------- */

export function AgendaCardSkeleton() {
  return (
    <Card className="min-w-0 lg:col-span-2">
      <CardHeader className="pb-2">
        <Skeleton className="h-5 w-24" />
        <Skeleton className="mt-1 h-4 w-48" />
      </CardHeader>
      <CardContent className="space-y-3">
        {[0, 1, 2].map((row) => (
          <Skeleton key={row} className="h-12 w-full" />
        ))}
      </CardContent>
    </Card>
  );
}

export function MonthCardSkeleton() {
  return (
    <Card className="min-w-0">
      <CardHeader className="pb-2">
        <Skeleton className="h-5 w-28" />
      </CardHeader>
      <CardContent className="space-y-3">
        <Skeleton className="h-9 w-32" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-12 w-full" />
      </CardContent>
    </Card>
  );
}
