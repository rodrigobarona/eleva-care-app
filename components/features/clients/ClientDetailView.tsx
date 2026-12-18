'use client';

import { RecordDialog } from '@/components/features/appointments/RecordDialog';
import { CancelPackDialog } from '@/components/features/cancellations/CancelPackDialog';
import { CancelSessionDialog } from '@/components/features/cancellations/CancelSessionDialog';
import { ClientInvoiceDataDialog } from '@/components/features/invoicing/ClientInvoiceDataDialog';
import {
  Callout,
  EmptyState,
  PageContainer,
  PageHeader,
  Panel,
  PanelHeader,
  SectionHeading,
  StatusBadge,
} from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import type { ClientInvoiceData } from '@/lib/payments/client-billing-details';
import { cn } from '@/lib/utils';
import type { ClientPackStatus, ClientSessionPayment } from '@/server/clients';
import type { EarningsStatusGroup } from '@/server/earnings';
import { ArrowLeft, Video } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { EARNINGS_STATUS_TONES, PACK_STATUS_TONES, PAYMENT_TONES } from './client-format';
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
  /** What the client gave for their invoice; null unless the session is paid. */
  invoiceData: ClientInvoiceData | null;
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
  /** What the client gave for their invoice; null when the pack was cancelled. */
  invoiceData: ClientInvoiceData | null;
};

export type ClientDetailViewModel = {
  /** The clients' invoice data couldn't be loaded: say so, since its buttons are missing. */
  invoiceDataUnavailable: boolean;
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
  /** The expert's schedule timezone, for the notes dialog. */
  timeZone: string;
};

export function BackToClients() {
  const t = useTranslations('app.clients.detail');
  return (
    <Link
      href="/appointments/patients"
      className="inline-flex items-center gap-2 text-sm text-eleva-neutral-900/60 hover:text-eleva-primary"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {t('back')}
    </Link>
  );
}

export function ClientDetailView({ client }: { client: ClientDetailViewModel }) {
  const t = useTranslations('app.clients.detail');
  const tInvoice = useTranslations('app.common.clientInvoice');

  return (
    <PageContainer>
      <div className="space-y-4">
        <BackToClients />
        <PageHeader
          title={
            <span className="flex min-w-0 items-center gap-4">
              <span
                aria-hidden="true"
                className="flex size-14 shrink-0 items-center justify-center rounded-full bg-eleva-primary/10 font-sans text-lg font-semibold text-eleva-primary"
              >
                {client.initials}
              </span>
              <span className="truncate">{client.name}</span>
            </span>
          }
          description={
            <>
              <span className="block truncate">
                {client.email}
                {client.phone ? <> · {client.phone}</> : null}
              </span>
              <span className="block text-xs">
                {t('clientSince', { date: client.clientSinceLabel })}
              </span>
            </>
          }
          actions={
            <ClientActions email={client.email} phone={client.phone} booking={client.booking} />
          }
        />
      </div>

      {/* Buttons that are simply missing would look like "no data was given". */}
      {client.invoiceDataUnavailable && <Callout tone="warning">{tInvoice('loadError')}</Callout>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label={t('stats.sessions')}
          value={String(client.sessionsCount)}
          hint={t('stats.comingUp', { count: client.upcomingCount })}
        />
        <Stat
          label={t('stats.clientPaid')}
          value={client.clientPaidLabel}
          hint={t('stats.clientPaidHint')}
        />
        <Stat
          label={t('stats.youEarned')}
          value={client.youEarnedLabel}
          hint={t.rich('stats.inBank', {
            amount: client.inBankLabel,
            link: (chunks) => (
              <Link
                href="/dashboard/earnings"
                className="underline underline-offset-4 hover:text-eleva-primary"
              >
                {chunks}
              </Link>
            ),
          })}
        />
        <Stat
          label={t('stats.packSessionsLeft')}
          value={String(client.packSessionsLeft)}
          hint={t('stats.activePacks', { count: client.activePacksCount })}
        />
      </div>

      <section aria-labelledby="client-sessions" className="space-y-4">
        <SectionHeading
          id="client-sessions"
          title={t('sessions.title')}
          description={t('sessions.description')}
        />
        <SessionList
          title={t('sessions.comingUp')}
          sessions={client.upcoming}
          empty={t('sessions.noneComingUp')}
          client={client}
          upcoming
        />
        <SessionList
          title={t('sessions.past')}
          sessions={client.past}
          empty={t('sessions.nonePast')}
          client={client}
        />
      </section>

      {client.packs.length > 0 && (
        <section aria-labelledby="client-packs" className="space-y-4">
          <SectionHeading
            id="client-packs"
            title={t('packsSection.title')}
            description={t('packsSection.description')}
          />
          <Panel variant="list">
            {client.packs.map((pack) => (
              <PackItem key={pack.id} pack={pack} clientName={client.name} />
            ))}
          </Panel>
        </section>
      )}
    </PageContainer>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint: ReactNode }) {
  return (
    <Panel className="p-4 sm:p-4">
      <p className="text-xs font-medium text-eleva-neutral-900/60">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight text-eleva-neutral-900">
        {value}
      </p>
      <p className="mt-0.5 text-xs text-eleva-neutral-900/60">{hint}</p>
    </Panel>
  );
}

function SessionList({
  title,
  sessions,
  empty,
  client,
  upcoming = false,
}: {
  title: string;
  sessions: ClientSessionView[];
  empty: string;
  client: ClientDetailViewModel;
  upcoming?: boolean;
}) {
  return (
    <Panel variant="list">
      <PanelHeader
        className="px-4 py-3"
        title={
          <>
            {title}{' '}
            <span className="tabular-nums text-eleva-neutral-900/50">{sessions.length}</span>
          </>
        }
      />
      {sessions.length === 0 ? (
        <EmptyState variant="inline" title={empty} />
      ) : (
        <ol className="divide-y divide-eleva-neutral-200">
          {sessions.map((session, index) => (
            <SessionItem
              key={session.id}
              session={session}
              isNext={upcoming && index === 0}
              upcoming={upcoming}
              client={client}
            />
          ))}
        </ol>
      )}
    </Panel>
  );
}

function SessionItem({
  session,
  isNext,
  upcoming,
  client,
}: {
  session: ClientSessionView;
  isNext: boolean;
  upcoming: boolean;
  client: ClientDetailViewModel;
}) {
  const t = useTranslations('app.clients');
  const cancelled =
    session.payment === 'refunded' ||
    session.payment === 'failed' ||
    session.payment === 'cancelled';
  const amounts = [
    session.clientPaidLabel &&
      (session.payment === 'awaiting_payment'
        ? t('amounts.toPay', { amount: session.clientPaidLabel })
        : t('amounts.clientPaid', { amount: session.clientPaidLabel })),
    session.youEarnLabel && t('amounts.youEarn', { amount: session.youEarnLabel }),
  ].filter(Boolean);

  return (
    <li className={cn('flex gap-4 px-4 py-4', isNext && 'bg-eleva-primary/5')}>
      <div
        className={cn(
          'flex w-14 shrink-0 flex-col items-center self-start rounded-lg border border-eleva-neutral-200 bg-white py-1.5 text-center leading-tight',
          cancelled && 'opacity-60',
        )}
      >
        <span className="text-[11px] font-medium uppercase text-eleva-neutral-900/60">
          {session.dateBlock.month}
        </span>
        <span className="text-xl font-semibold tabular-nums text-eleva-neutral-900">
          {session.dateBlock.day}
        </span>
        <span className="text-[11px] text-eleva-neutral-900/60">{session.dateBlock.year}</span>
      </div>

      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <p
              className={cn(
                'font-medium text-eleva-neutral-900',
                cancelled && 'text-eleva-neutral-900/60 line-through',
              )}
            >
              {session.serviceName}
            </p>
            <p className="text-sm text-eleva-neutral-900/60">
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
            {isNext && (
              <StatusBadge tone="info" dot>
                {t('detail.next')}
              </StatusBadge>
            )}
            <StatusBadge tone={PAYMENT_TONES[session.payment]}>
              {t(`payment.${session.payment}`)}
            </StatusBadge>
            {session.youEarnLabel && session.earningsStatus && (
              <StatusBadge tone={EARNINGS_STATUS_TONES[session.earningsStatus]}>
                {t(`earningsStatus.${session.earningsStatus}`)}
              </StatusBadge>
            )}
          </div>
        </div>

        {amounts.length > 0 && !cancelled && (
          <p className="text-xs text-eleva-neutral-900/60">{amounts.join(' · ')}</p>
        )}

        {session.guestNotes && (
          <blockquote className="border-l-2 border-eleva-neutral-200 pl-3 text-sm text-eleva-neutral-900/70">
            <span className="text-xs font-medium text-eleva-neutral-900">
              {t('detail.clientNote')}{' '}
            </span>
            {session.guestNotes}
          </blockquote>
        )}

        {/* A refunded session keeps its invoice data: the expert may owe a credit note. */}
        {(!cancelled || session.invoiceData) && (
          <div className="flex flex-wrap gap-2">
            {!cancelled && upcoming && session.meetingUrl && (
              <Button size="sm" asChild>
                <a href={session.meetingUrl} target="_blank" rel="noopener noreferrer">
                  <Video aria-hidden />
                  {t('detail.join')}
                </a>
              </Button>
            )}
            {!cancelled && (
              <RecordDialog
                meetingId={session.id}
                guestName={client.name}
                guestEmail={client.email}
                appointmentDate={session.startTime}
                timeZone={client.timeZone}
              />
            )}
            {session.invoiceData && <ClientInvoiceDataDialog data={session.invoiceData} />}
            {!cancelled && upcoming && (
              <CancelSessionDialog meetingId={session.id} clientName={client.name} />
            )}
          </div>
        )}
      </div>
    </li>
  );
}

function PackItem({ pack, clientName }: { pack: ClientPackView; clientName: string }) {
  const t = useTranslations('app.clients.packs');
  const details = [
    t('bought', { date: pack.purchasedLabel }),
    pack.clientPaidLabel,
    pack.expiresLabel &&
      (pack.status === 'expired'
        ? t('expired', { date: pack.expiresLabel })
        : t('expires', { date: pack.expiresLabel })),
  ].filter(Boolean);
  const used = t('used', { used: pack.sessionsUsed, total: pack.sessionsTotal });

  return (
    <div className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium text-eleva-neutral-900">{pack.name}</p>
        <StatusBadge tone={PACK_STATUS_TONES[pack.status]}>
          {t(`status.${pack.status}`)}
        </StatusBadge>
      </div>
      <div className="flex items-center gap-3">
        <Progress
          value={pack.sessionsTotal ? (pack.sessionsUsed / pack.sessionsTotal) * 100 : 0}
          className="h-1.5 bg-eleva-primary/10 [&>div]:bg-eleva-primary"
          aria-label={used}
        />
        <span className="shrink-0 text-xs tabular-nums text-eleva-neutral-900/60">
          {used}
          {pack.status === 'active' && ` · ${t('left', { count: pack.sessionsLeft })}`}
        </span>
      </div>
      <p className="text-xs text-eleva-neutral-900/60">{details.join(' · ')}</p>
      {(pack.invoiceData || pack.status !== 'cancelled') && (
        <div className="flex flex-wrap gap-2 pt-1">
          {pack.invoiceData && <ClientInvoiceDataDialog data={pack.invoiceData} />}
          {pack.status !== 'cancelled' && (
            <CancelPackDialog packPurchaseId={pack.id} clientName={clientName} />
          )}
        </div>
      )}
    </div>
  );
}
