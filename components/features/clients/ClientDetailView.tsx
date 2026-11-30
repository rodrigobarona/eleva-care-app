import { RecordDialog } from '@/components/features/appointments/RecordDialog';
import { EarningsStatusBadge } from '@/components/features/earnings/EarningsStatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import type { ClientPackStatus, ClientSessionPayment } from '@/server/clients';
import type { EarningsStatusGroup } from '@/server/earnings';
import { ArrowLeft, Video } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { ClientActions, type ClientBookingLink } from './ClientActions';

/** One session, with every date and amount already formatted on the server. */
export type ClientSessionView = {
  id: string;
  startTime: Date;
  dateBlock: { weekday: string; day: string; month: string; year: string };
  timeRange: string;
  relative: string | null;
  serviceName: string;
  payment: ClientSessionPayment;
  clientPaidLabel: string | null;
  youEarnLabel: string | null;
  earningsStatus: EarningsStatusGroup | null;
  meetingUrl: string | null;
  guestNotes: string | null;
};

export type ClientPackView = {
  id: string;
  name: string;
  status: ClientPackStatus;
  sessionsUsed: number;
  sessionsTotal: number;
  sessionsLeft: number;
  purchasedLabel: string;
  expiresLabel: string | null;
  clientPaidLabel: string;
};

export type ClientDetailViewModel = {
  name: string;
  email: string;
  phone: string | null;
  initials: string;
  clientSinceLabel: string;
  sessionsCount: number;
  upcomingCount: number;
  clientPaidLabel: string;
  youEarnedLabel: string;
  inBankLabel: string;
  packSessionsLeft: number;
  activePacksCount: number;
  /** Soonest first. */
  upcoming: ClientSessionView[];
  /** Newest first. */
  past: ClientSessionView[];
  packs: ClientPackView[];
  booking: ClientBookingLink | null;
};

const PAYMENT_BADGES: Record<ClientSessionPayment, { label: string; className: string }> = {
  paid: { label: 'Paid', className: 'bg-green-50 text-green-700' },
  awaiting_payment: { label: 'Awaiting payment', className: 'bg-orange-50 text-orange-700' },
  refunded: { label: 'Refunded', className: 'bg-slate-100 text-slate-700' },
  failed: { label: 'Payment failed', className: 'bg-red-50 text-red-700' },
  free: { label: 'Free', className: 'bg-muted text-muted-foreground' },
};

/** Same wording as the earnings page. */
const EARNINGS_STATUS_LABELS: Record<EarningsStatusGroup, string> = {
  awaiting_payment: 'Waiting for payment',
  scheduled: 'Waiting for the session',
  available: 'Ready for payout',
  on_the_way: 'On the way',
  paid_out: 'In your bank',
  refunded: 'Refunded',
  issue: 'Needs attention',
  sale: 'Pack sale',
};

const PACK_STATUS: Record<ClientPackStatus, { label: string; className: string }> = {
  active: { label: 'Active', className: 'bg-violet-50 text-violet-700' },
  used_up: { label: 'Used up', className: 'bg-muted text-muted-foreground' },
  expired: { label: 'Expired', className: 'bg-muted text-muted-foreground' },
  cancelled: { label: 'Cancelled', className: 'bg-slate-100 text-slate-700' },
};

const plural = (count: number, one: string, other: string) =>
  `${count} ${count === 1 ? one : other}`;

export function BackToClients() {
  return (
    <Link
      href="/appointments/patients"
      className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="h-4 w-4" />
      All clients
    </Link>
  );
}

export function ClientDetailView({ client }: { client: ClientDetailViewModel }) {
  return (
    <div className="container max-w-5xl space-y-6 py-8">
      <BackToClients />

      <header className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="flex min-w-0 items-center gap-4">
          <span
            aria-hidden="true"
            className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-eleva-primary/10 text-lg font-semibold text-eleva-primary"
          >
            {client.initials}
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-bold tracking-tight">{client.name}</h1>
            <p className="truncate text-sm text-muted-foreground">
              {client.email}
              {client.phone && <> · {client.phone}</>}
            </p>
            <p className="text-xs text-muted-foreground">Client since {client.clientSinceLabel}</p>
          </div>
        </div>
        <ClientActions email={client.email} phone={client.phone} booking={client.booking} />
      </header>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Sessions"
          value={String(client.sessionsCount)}
          hint={client.upcomingCount ? `${client.upcomingCount} coming up` : 'None coming up'}
        />
        <Stat label="Client paid" value={client.clientPaidLabel} hint="Sessions and packs" />
        <Stat
          label="You earned"
          value={client.youEarnedLabel}
          hint={
            <>
              {client.inBankLabel} in your bank ·{' '}
              <Link href="/dashboard/earnings" className="underline underline-offset-4">
                Earnings
              </Link>
            </>
          }
        />
        <Stat
          label="Pack sessions left"
          value={String(client.packSessionsLeft)}
          hint={
            client.activePacksCount
              ? `From ${plural(client.activePacksCount, 'active pack', 'active packs')}`
              : 'No active pack'
          }
        />
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Sessions</CardTitle>
          <CardDescription>
            Open a session&apos;s notes to read or write your record of it.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <SessionSection
            title="Coming up"
            sessions={client.upcoming}
            empty="No sessions coming up."
            clientName={client.name}
            clientEmail={client.email}
            upcoming
          />
          <SessionSection
            title="Past"
            sessions={client.past}
            empty="No past sessions yet."
            clientName={client.name}
            clientEmail={client.email}
          />
        </CardContent>
      </Card>

      {client.packs.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Packs</CardTitle>
            <CardDescription>Sessions bought in advance; each booking uses one.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y">
              {client.packs.map((pack) => (
                <PackItem key={pack.id} pack={pack} />
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint: ReactNode }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{value}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
      </CardContent>
    </Card>
  );
}

function SessionSection({
  title,
  sessions,
  empty,
  clientName,
  clientEmail,
  upcoming = false,
}: {
  title: string;
  sessions: ClientSessionView[];
  empty: string;
  clientName: string;
  clientEmail: string;
  upcoming?: boolean;
}) {
  return (
    <section aria-label={title}>
      <h3 className="mb-1 text-sm font-medium text-muted-foreground">
        {title} <span className="tabular-nums">({sessions.length})</span>
      </h3>
      {sessions.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          {empty}
        </p>
      ) : (
        <ol className="divide-y">
          {sessions.map((session, index) => (
            <SessionItem
              key={session.id}
              session={session}
              isNext={upcoming && index === 0}
              upcoming={upcoming}
              clientName={clientName}
              clientEmail={clientEmail}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

function SessionItem({
  session,
  isNext,
  upcoming,
  clientName,
  clientEmail,
}: {
  session: ClientSessionView;
  isNext: boolean;
  upcoming: boolean;
  clientName: string;
  clientEmail: string;
}) {
  const cancelled = session.payment === 'refunded' || session.payment === 'failed';
  const payment = PAYMENT_BADGES[session.payment];
  const amounts = [
    session.clientPaidLabel &&
      (session.payment === 'awaiting_payment'
        ? `${session.clientPaidLabel} to pay`
        : `Client paid ${session.clientPaidLabel}`),
    session.youEarnLabel && `you earn ${session.youEarnLabel}`,
  ].filter(Boolean);

  return (
    <li className={cn('flex gap-4 py-4', isNext && '-mx-3 rounded-lg bg-eleva-primary/5 px-3')}>
      <div
        className={cn(
          'flex w-14 shrink-0 flex-col items-center self-start rounded-lg border bg-background py-1.5 text-center leading-tight',
          cancelled && 'opacity-60',
        )}
      >
        <span className="text-[11px] font-medium uppercase text-muted-foreground">
          {session.dateBlock.month}
        </span>
        <span className="text-xl font-semibold tabular-nums">{session.dateBlock.day}</span>
        <span className="text-[11px] text-muted-foreground">{session.dateBlock.year}</span>
      </div>

      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <p className={cn('font-medium', cancelled && 'text-muted-foreground line-through')}>
              {session.serviceName}
            </p>
            <p className="text-sm text-muted-foreground">
              {session.dateBlock.weekday} · {session.timeRange}
              {session.relative && (
                <span className={cn(isNext && 'font-medium text-eleva-primary')}>
                  {' '}
                  · {session.relative}
                </span>
              )}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {isNext && <Badge className="bg-eleva-primary hover:bg-eleva-primary">Next</Badge>}
            <Badge variant="outline" className={payment.className}>
              {payment.label}
            </Badge>
            {session.youEarnLabel && session.earningsStatus && (
              <EarningsStatusBadge
                statusGroup={session.earningsStatus}
                label={EARNINGS_STATUS_LABELS[session.earningsStatus]}
              />
            )}
          </div>
        </div>

        {amounts.length > 0 && !cancelled && (
          <p className="text-xs text-muted-foreground">{amounts.join(' · ')}</p>
        )}

        {session.guestNotes && (
          <blockquote className="border-l-2 pl-3 text-sm text-muted-foreground">
            <span className="text-xs font-medium not-italic text-foreground">
              Client&apos;s note:{' '}
            </span>
            {session.guestNotes}
          </blockquote>
        )}

        {!cancelled && (
          <div className="flex flex-wrap gap-2">
            {upcoming && session.meetingUrl && (
              <Button size="sm" asChild>
                <a href={session.meetingUrl} target="_blank" rel="noopener noreferrer">
                  <Video className="mr-2 h-4 w-4" />
                  Join meeting
                </a>
              </Button>
            )}
            <RecordDialog
              meetingId={session.id}
              guestName={clientName}
              guestEmail={clientEmail}
              appointmentDate={session.startTime}
              triggerLabel="Notes"
            />
          </div>
        )}
      </div>
    </li>
  );
}

function PackItem({ pack }: { pack: ClientPackView }) {
  const status = PACK_STATUS[pack.status];
  const details = [
    `Bought ${pack.purchasedLabel}`,
    pack.clientPaidLabel,
    pack.expiresLabel &&
      `${pack.status === 'expired' ? 'Expired' : 'Expires'} ${pack.expiresLabel}`,
  ].filter(Boolean);

  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">{pack.name}</p>
        <Badge variant="outline" className={status.className}>
          {status.label}
        </Badge>
      </div>
      <div className="flex items-center gap-3">
        <Progress
          value={pack.sessionsTotal ? (pack.sessionsUsed / pack.sessionsTotal) * 100 : 0}
          className="h-1.5 bg-violet-100 [&>div]:bg-violet-500"
          aria-label={`${pack.sessionsUsed} of ${pack.sessionsTotal} sessions used`}
        />
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {pack.sessionsUsed} of {pack.sessionsTotal} used
          {pack.status === 'active' && ` · ${pack.sessionsLeft} left`}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">{details.join(' · ')}</p>
    </li>
  );
}
