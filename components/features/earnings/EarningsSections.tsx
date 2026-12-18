import { SectionError } from '@/components/features/dashboard/SectionError';
import { EmptyState, Panel, SectionHeading, StatusBadge } from '@/components/shared/page';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { generateCustomerId } from '@/lib/utils/customerUtils';
import type {
  EarningsCustomerBreakdownItem,
  EarningsPayoutGroup,
  EarningsRecord,
  EarningsSummary,
  NextPayment,
} from '@/server/earnings';
import type { FeeInvoiceLinks } from '@/server/invoicing/invoices';
import {
  Banknote,
  CalendarClock,
  ChevronRight,
  Landmark,
  Package,
  ReceiptText,
  Send,
  Users,
} from 'lucide-react';
import type { getTranslations } from 'next-intl/server';
import Link from 'next/link';

import type { EarningsFormatter } from './earnings-format';
import { RecordInvoiceLink } from './EarningsInvoices';
import { EarningsStatusBadge } from './EarningsStatusBadge';

export type EarningsTranslator = Awaited<ReturnType<typeof getTranslations<'earnings'>>>;

type SectionProps = {
  t: EarningsTranslator;
  fmt: EarningsFormatter;
};

const MAX_NEXT_PAYMENT_NAMES = 4;

function clientHref(userId: string, email: string) {
  return `/appointments/patients/${generateCustomerId(userId, email)}`;
}

function ClientName({
  name,
  email,
  userId,
}: {
  name: string;
  email: string | null | undefined;
  userId: string;
}) {
  if (!email) return <>{name}</>;
  return (
    <Link href={clientHref(userId, email)} className="underline-offset-4 hover:underline">
      {name}
    </Link>
  );
}

export function serviceLabel(record: EarningsRecord, t: EarningsTranslator) {
  return (
    record.serviceName ??
    (record.sourceType === 'pack' ? t('types.defaultPack') : t('types.defaultService'))
  );
}

/** "−€10.00 code NATAL10" (or without the code when it isn't known). */
export function discountLabel(record: EarningsRecord, { t, fmt }: SectionProps) {
  const discount = fmt.money(record.discountAmount, record.currency);
  return record.discountCode
    ? t('activity.discountCode', { discount, code: record.discountCode })
    : t('activity.discount', { discount });
}

/** Where the row's money is, in words, with its bank date. */
export function bankLine(record: EarningsRecord, { t, fmt }: SectionProps) {
  if (record.statusGroup === 'awaiting_payment') return t('comingUp.awaiting');
  if (!record.bankDate) return t('comingUp.noDate');
  const date = fmt.bankDay(record.bankDate);
  return record.bankDateIsEstimate
    ? t('comingUp.bankBy', { date })
    : t('comingUp.arrives', { date });
}

/* ---------- Next payment ---------- */

export function NextPaymentCard({
  nextPayment,
  recordsById,
  bankAccountLast4,
  userId,
  t,
  fmt,
}: SectionProps & {
  nextPayment: NextPayment | null;
  recordsById: Record<string, EarningsRecord>;
  bankAccountLast4: string | null;
  userId: string;
}) {
  if (!nextPayment) {
    return (
      <section aria-labelledby="earnings-next" className="space-y-3">
        <SectionHeading id="earnings-next" title={t('next.title')} />
        <Panel className="p-0 sm:p-0">
          <EmptyState variant="inline" title={t('next.none')} description={t('next.noneHint')} />
        </Panel>
      </section>
    );
  }

  const records = nextPayment.recordIds
    .map((id) => recordsById[id])
    .filter((record): record is EarningsRecord => Boolean(record));
  const shown = records.slice(0, MAX_NEXT_PAYMENT_NAMES);
  const bankBy = nextPayment.bankBy ? fmt.bankDay(nextPayment.bankBy) : null;
  const Icon = nextPayment.kind === 'on_the_way' ? Send : CalendarClock;

  return (
    <section aria-labelledby="earnings-next" className="space-y-3">
      <SectionHeading id="earnings-next" title={t('next.title')} />
      <Panel className="space-y-3 border-eleva-success/25 bg-eleva-success/5">
        <div className="flex items-start gap-3">
          <Icon className="mt-2 size-4 shrink-0 text-eleva-success" aria-hidden />
          <div>
            <p className="text-3xl font-semibold tabular-nums tracking-tight text-eleva-neutral-900">
              {fmt.money(nextPayment.amount, nextPayment.currency)}
            </p>
            {bankBy && (
              <p className="mt-1 text-sm font-medium text-eleva-success">
                {nextPayment.kind === 'on_the_way'
                  ? t('next.onTheWay', { date: bankBy })
                  : t('next.estimated', { date: bankBy })}
              </p>
            )}
          </div>
        </div>
        {records.length > 0 && (
          <p className="text-sm text-eleva-neutral-900/70">
            <span className="font-medium text-eleva-neutral-900">
              {t('next.sessions', { count: records.length })}
            </span>
            {': '}
            {shown.map((record, index) => (
              <span key={record.id}>
                {index > 0 && ', '}
                <ClientName
                  name={record.customerName}
                  email={record.customerEmail}
                  userId={userId}
                />
                {record.sessionStartTime && ` (${fmt.day(record.sessionStartTime)})`}
              </span>
            ))}
            {records.length > shown.length &&
              ` ${t('next.more', { count: records.length - shown.length })}`}
          </p>
        )}
        {nextPayment.otherAmount > 0 && (
          <p className="text-sm text-eleva-neutral-900/70">
            {t('next.other', { amount: fmt.money(nextPayment.otherAmount, nextPayment.currency) })}
          </p>
        )}
        {(bankAccountLast4 || nextPayment.kind === 'estimated') && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-eleva-neutral-900/60">
            {bankAccountLast4 && (
              <span>{t('next.toAccount', { last4: `··${bankAccountLast4}` })}</span>
            )}
            {nextPayment.kind === 'estimated' && <span>{t('next.estimateNote')}</span>}
          </div>
        )}
      </Panel>
    </section>
  );
}

/* ---------- Period total ---------- */

export function EarningsBuckets({
  summary,
  periodLabel,
  t,
  fmt,
}: SectionProps & { summary: EarningsSummary; periodLabel: string }) {
  const buckets = [
    {
      key: 'waiting',
      icon: CalendarClock,
      amount: summary.scheduledAmount + summary.availableAmount,
      className: 'text-eleva-warning',
    },
    {
      key: 'onTheWay',
      icon: Send,
      amount: summary.onTheWayAmount,
      className: 'text-eleva-primary',
    },
    {
      key: 'inBank',
      icon: Landmark,
      amount: summary.paidOutAmount,
      className: 'text-eleva-success',
    },
    {
      key: 'packs',
      icon: Package,
      amount: summary.packSalesAmount,
      className: 'text-eleva-primary',
    },
  ] as const;

  const notCounted = [
    summary.awaitingPaymentAmount > 0 &&
      t('notCounted.awaiting', { amount: fmt.money(summary.awaitingPaymentAmount) }),
    summary.refundedAmount > 0 &&
      t('notCounted.refunded', { amount: fmt.money(summary.refundedAmount) }),
    summary.issueAmount > 0 && t('notCounted.issue', { amount: fmt.money(summary.issueAmount) }),
  ].filter((line): line is string => Boolean(line));

  return (
    <section className="space-y-4" aria-labelledby="earnings-period-total">
      <div>
        <SectionHeading
          id="earnings-period-total"
          title={t('period.earned', { period: periodLabel })}
        />
        <p className="mt-1 text-4xl font-semibold tabular-nums tracking-tight text-eleva-neutral-900">
          {fmt.money(summary.netAmount)}
        </p>
        <p className="mt-1 text-sm text-eleva-neutral-900/70">
          {t('period.counts', {
            sessions: summary.totalSessions,
            packs: summary.totalPackSales,
            clients: summary.totalCustomers,
          })}
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {buckets.map(({ key, icon: Icon, amount, className }) => (
          <Panel key={key} className="space-y-1 sm:p-4">
            <div className="flex items-center gap-2 text-sm font-medium text-eleva-neutral-900">
              <Icon className={cn('size-4', className)} aria-hidden />
              {t(`buckets.${key}.title`)}
            </div>
            <p className="text-2xl font-semibold tabular-nums text-eleva-neutral-900">
              {fmt.money(amount)}
            </p>
            <p className="text-xs text-eleva-neutral-900/60">{t(`buckets.${key}.description`)}</p>
          </Panel>
        ))}
      </div>

      <p className="text-xs text-eleva-neutral-900/60">
        {t('period.addsUp', { total: fmt.money(summary.netAmount) })}
        {notCounted.length > 0 && ` ${t('notCounted.title')} ${notCounted.join(' · ')}.`}
      </p>
    </section>
  );
}

/* ---------- Coming up ---------- */

export function ComingUpList({
  records,
  userId,
  t,
  fmt,
}: SectionProps & { records: EarningsRecord[]; userId: string }) {
  return (
    <section aria-labelledby="earnings-coming-up" className="space-y-3">
      <SectionHeading
        id="earnings-coming-up"
        title={t('comingUp.title')}
        description={t('comingUp.description')}
      />
      {records.length === 0 ? (
        <EmptyState icon={CalendarClock} title={t('comingUp.empty')} />
      ) : (
        <Panel variant="list">
          {records.map((record) => (
            <div
              key={record.id}
              className="flex flex-col gap-2 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 flex-1">
                <p className="font-medium text-eleva-neutral-900">
                  <ClientName
                    name={record.customerName}
                    email={record.customerEmail}
                    userId={userId}
                  />
                  <span className="font-normal text-eleva-neutral-900/60">
                    {' · '}
                    {serviceLabel(record, t)}
                  </span>
                </p>
                <p className="text-xs text-eleva-neutral-900/60">
                  {record.sessionStartTime &&
                    t('comingUp.session', { date: fmt.sessionTime(record.sessionStartTime) })}
                  {' · '}
                  {record.discountAmount > 0
                    ? t('comingUp.breakdownDiscount', {
                        gross: fmt.money(record.grossAmount, record.currency),
                        discount: discountLabel(record, { t, fmt }),
                        fee: fmt.money(record.platformFeeAmount, record.currency),
                      })
                    : t('comingUp.breakdown', {
                        gross: fmt.money(record.grossAmount, record.currency),
                        fee: fmt.money(record.platformFeeAmount, record.currency),
                      })}
                </p>
              </div>
              <div className="shrink-0 sm:text-right">
                <p className="font-semibold tabular-nums text-eleva-neutral-900">
                  {fmt.money(record.netAmount, record.currency)}
                </p>
                <p className="text-xs text-eleva-neutral-900/60">{bankLine(record, { t, fmt })}</p>
              </div>
            </div>
          ))}
        </Panel>
      )}
    </section>
  );
}

/* ---------- Paid to your bank ---------- */

const PAYOUT_TONES = {
  paid: 'success',
  in_transit: 'info',
  pending: 'info',
  failed: 'danger',
} as const;

export function PayoutHistory({
  payouts,
  recordsById,
  periodLabel,
  hasStripeAccount,
  stripeAvailable,
  userId,
  t,
  fmt,
}: SectionProps & {
  payouts: EarningsPayoutGroup[];
  recordsById: Record<string, EarningsRecord>;
  periodLabel: string;
  hasStripeAccount: boolean;
  stripeAvailable: boolean;
  userId: string;
}) {
  return (
    <section aria-labelledby="earnings-paid" className="space-y-3">
      <SectionHeading
        id="earnings-paid"
        title={t('paid.title')}
        description={t('paid.description', { period: periodLabel })}
      />
      {hasStripeAccount && !stripeAvailable ? (
        <SectionError title={t('paid.unavailable')} />
      ) : payouts.length === 0 ? (
        <EmptyState icon={Landmark} title={t('paid.empty', { period: periodLabel })} />
      ) : (
        // One card per payment so it's clear which sessions belong to which.
        <ul className="space-y-3">
          {payouts.map((payout) => {
            const sessions = payout.recordIds
              .map((id) => recordsById[id])
              .filter((record): record is EarningsRecord => Boolean(record));
            const failed = payout.status === 'failed';
            const arrived = payout.status === 'paid';
            const statusKey = (['paid', 'in_transit', 'pending', 'failed'] as const).find(
              (key) => key === payout.status,
            );
            const sessionsTotal = sessions.reduce((sum, record) => sum + record.netAmount, 0);
            // Stripe sometimes pays one session out in two payments (e.g. 59.50
            // and later 8.50): this payment then covers only part of it.
            const partial = sessions.length > 0 && payout.amount < sessionsTotal;

            return (
              <li
                key={payout.id}
                className="overflow-hidden rounded-lg border border-eleva-neutral-200 bg-white text-sm"
              >
                <div className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="flex items-center gap-3">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-eleva-neutral-100">
                      <Banknote className="size-4 text-eleva-neutral-900/60" aria-hidden />
                    </span>
                    <div>
                      <p className="text-base font-semibold tabular-nums text-eleva-neutral-900">
                        {fmt.money(payout.amount, payout.currency)}
                      </p>
                      <p className="text-xs text-eleva-neutral-900/60">
                        {failed
                          ? t('paid.failed')
                          : payout.arrivalDate
                            ? arrived
                              ? t('paid.arrived', { date: fmt.bankDay(payout.arrivalDate) })
                              : t('paid.arrives', { date: fmt.bankDay(payout.arrivalDate) })
                            : null}
                      </p>
                    </div>
                  </div>
                  {statusKey && (
                    <StatusBadge
                      tone={PAYOUT_TONES[statusKey]}
                      dot={statusKey === 'in_transit' || statusKey === 'pending'}
                    >
                      {t(`paid.status.${statusKey}`)}
                    </StatusBadge>
                  )}
                </div>
                {(sessions.length > 0 || payout.otherAmount > 0) && (
                  <div className="border-t border-eleva-neutral-200 bg-eleva-neutral-100/60 px-4 py-3 sm:pl-16">
                    <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-eleva-neutral-900/50">
                      {t('paid.includes')}
                    </p>
                    <ul className="space-y-1.5">
                      {sessions.map((record) => (
                        <li
                          key={record.id}
                          className="flex items-baseline justify-between gap-3 text-xs"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="font-medium text-eleva-neutral-900">
                              <ClientName
                                name={record.customerName}
                                email={record.customerEmail}
                                userId={userId}
                              />
                            </span>
                            <span className="text-eleva-neutral-900/60">
                              {' · '}
                              {serviceLabel(record, t)}
                              {record.sessionStartTime && ` · ${fmt.day(record.sessionStartTime)}`}
                              {record.discountAmount > 0 &&
                                ` · ${discountLabel(record, { t, fmt })}`}
                            </span>
                          </span>
                          <span className="shrink-0 tabular-nums text-eleva-neutral-900/60">
                            {partial && sessions.length === 1
                              ? t('paid.partOf', {
                                  amount: fmt.money(payout.amount, payout.currency),
                                  total: fmt.money(record.netAmount, record.currency),
                                })
                              : fmt.money(record.netAmount, record.currency)}
                          </span>
                        </li>
                      ))}
                      {payout.otherAmount > 0 && (
                        <li className="flex items-baseline justify-between gap-3 text-xs text-eleva-neutral-900/60">
                          <span>{t('paid.other')}</span>
                          <span className="tabular-nums">
                            {fmt.money(payout.otherAmount, payout.currency)}
                          </span>
                        </li>
                      )}
                    </ul>
                    {partial && (
                      <p className="mt-2 text-xs text-eleva-neutral-900/60">
                        {t('paid.partialNote')}
                      </p>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/* ---------- All activity ---------- */

export function ActivityLedger({
  entries,
  periodLabel,
  userId,
  invoiceLinks,
  t,
  fmt,
}: SectionProps & {
  entries: EarningsRecord[];
  periodLabel: string;
  userId: string;
  /** Eleva's fee invoice for each record that has one. */
  invoiceLinks: FeeInvoiceLinks;
}) {
  return (
    <section aria-labelledby="earnings-ledger" className="space-y-3">
      <SectionHeading
        id="earnings-ledger"
        title={t('activity.ledgerTitle')}
        description={t('activity.ledgerDescription', { period: periodLabel })}
      />
      {entries.length === 0 ? (
        <EmptyState icon={ReceiptText} title={t('activity.empty')} />
      ) : (
        <Panel className="overflow-x-auto p-0 sm:p-0">
          <TooltipProvider>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('activity.columns.date')}</TableHead>
                  <TableHead>{t('activity.columns.description')}</TableHead>
                  <TableHead className="text-right">{t('activity.columns.clientPaid')}</TableHead>
                  <TableHead className="text-right">{t('activity.columns.youEarn')}</TableHead>
                  <TableHead className="text-right">{t('activity.columns.status')}</TableHead>
                  <TableHead>{t('activity.columns.invoice')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {entries.map((entry) => (
                  <TableRow key={entry.id} className="align-top">
                    <TableCell className="whitespace-nowrap text-sm">
                      {entry.sourceType === 'session' && entry.sessionStartTime ? (
                        <>
                          <p className="font-medium text-eleva-neutral-900">
                            {fmt.sessionTime(entry.sessionStartTime)}
                          </p>
                          <p className="text-xs text-eleva-neutral-900/60">
                            {t('activity.booked', { date: fmt.day(entry.paidAt) })}
                          </p>
                          {entry.bankDate && entry.statusGroup !== 'issue' && (
                            <p className="text-xs text-eleva-neutral-900/60">
                              {entry.bankDateIsEstimate
                                ? t('activity.bankBy', { date: fmt.bankDay(entry.bankDate) })
                                : t('activity.inBankOn', { date: fmt.bankDay(entry.bankDate) })}
                            </p>
                          )}
                        </>
                      ) : (
                        <p className="font-medium text-eleva-neutral-900">
                          {t('activity.purchased', { date: fmt.day(entry.paidAt) })}
                        </p>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <StatusBadge tone={entry.sourceType === 'pack' ? 'info' : 'neutral'}>
                          {entry.sourceType === 'pack' ? t('types.pack') : t('types.session')}
                        </StatusBadge>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-eleva-neutral-900">
                            <ClientName
                              name={entry.customerName}
                              email={entry.customerEmail}
                              userId={userId}
                            />
                          </p>
                          <p className="truncate text-xs text-eleva-neutral-900/60">
                            {serviceLabel(entry, t)}
                          </p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-right text-sm tabular-nums">
                      {fmt.money(entry.grossAmount, entry.currency)}
                      {entry.discountAmount > 0 ? (
                        <span className="block text-xs text-eleva-neutral-900/60">
                          {discountLabel(entry, { t, fmt })}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right text-sm">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="cursor-default font-medium tabular-nums">
                            {fmt.money(entry.netAmount, entry.currency)}
                          </span>
                        </TooltipTrigger>
                        <TooltipContent side="left" className="text-xs">
                          {t('activity.fee', {
                            fee: fmt.money(entry.platformFeeAmount, entry.currency),
                          })}
                          {entry.discountAmount > 0
                            ? ` · ${t('activity.discountCovered', {
                                discount: fmt.money(entry.discountAmount, entry.currency),
                              })}`
                            : null}
                        </TooltipContent>
                      </Tooltip>
                    </TableCell>
                    <TableCell className="text-right">
                      <EarningsStatusBadge
                        statusGroup={entry.statusGroup}
                        label={t(`status.${entry.statusGroup}`)}
                      />
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <RecordInvoiceLink record={entry} links={invoiceLinks} t={t} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TooltipProvider>
        </Panel>
      )}
    </section>
  );
}

/* ---------- Clients ---------- */

export function ClientsBreakdown({
  customers,
  periodLabel,
  userId,
  t,
  fmt,
}: SectionProps & {
  customers: EarningsCustomerBreakdownItem[];
  periodLabel: string;
  userId: string;
}) {
  return (
    <section aria-labelledby="earnings-clients" className="space-y-3">
      <SectionHeading
        id="earnings-clients"
        title={t('clients.title', { period: periodLabel })}
        description={t('clients.description')}
      />
      {customers.length === 0 ? (
        <EmptyState icon={Users} title={t('clients.empty')} />
      ) : (
        <Panel className="overflow-x-auto p-0 sm:p-0">
          <TooltipProvider>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('clients.columns.client')}</TableHead>
                  <TableHead className="text-right">{t('clients.columns.items')}</TableHead>
                  <TableHead className="text-right">{t('clients.columns.clientPaid')}</TableHead>
                  <TableHead className="text-right">{t('clients.columns.youEarn')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {customers.map((customer) => (
                  <TableRow key={customer.customerEmail || customer.customerName}>
                    <TableCell>
                      <p className="font-medium text-eleva-neutral-900">
                        <ClientName
                          name={customer.customerName}
                          email={customer.customerEmail}
                          userId={userId}
                        />
                      </p>
                      <p className="text-xs text-eleva-neutral-900/60">
                        {customer.customerEmail || t('clients.noEmail')}
                      </p>
                    </TableCell>
                    <TableCell className="text-right">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="cursor-default tabular-nums">
                            {customer.totalLineItems}
                          </span>
                        </TooltipTrigger>
                        <TooltipContent side="left" className="text-xs">
                          {t('clients.itemsTooltip', {
                            sessions: customer.sessionsCount,
                            packs: customer.packSalesCount,
                          })}
                        </TooltipContent>
                      </Tooltip>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {fmt.money(customer.grossAmount)}
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">
                      {fmt.money(customer.netAmount)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TooltipProvider>
        </Panel>
      )}
    </section>
  );
}

/* ---------- How you get paid ---------- */

export function HowYouGetPaid({
  feePercent,
  clearingDays,
  t,
}: Pick<SectionProps, 't'> & { feePercent: number; clearingDays: number }) {
  const steps = ['pay', 'fee', 'release', 'bank'] as const;

  return (
    <Panel id="how-you-get-paid" className="scroll-mt-6 p-0 sm:p-0">
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 p-4 sm:px-6 [&::-webkit-details-marker]:hidden">
          <h2 className="font-serif text-xl font-normal tracking-tight text-eleva-primary">
            {t('howItWorks.title')}
          </h2>
          <ChevronRight
            className="size-4 text-eleva-neutral-900/50 transition-transform group-open:rotate-90"
            aria-hidden
          />
        </summary>
        <div className="space-y-4 px-4 pb-4 sm:px-6 sm:pb-6">
          <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {steps.map((step, index) => (
              <li key={step} className="rounded-md border border-eleva-neutral-200 p-3">
                <p className="text-xs font-medium text-eleva-neutral-900/60">{index + 1}</p>
                <p className="text-sm font-medium text-eleva-neutral-900">
                  {t(`howItWorks.steps.${step}.title`, { percent: feePercent })}
                </p>
                <p className="mt-1 text-xs text-eleva-neutral-900/60">
                  {t(`howItWorks.steps.${step}.description`, {
                    percent: feePercent,
                    expertPercent: 100 - feePercent,
                    days: clearingDays,
                  })}
                </p>
              </li>
            ))}
          </ol>
          <p className="text-xs text-eleva-neutral-900/60">
            {t('howItWorks.packs', { percent: feePercent })}
          </p>
          <p className="text-xs text-eleva-neutral-900/60">{t('howItWorks.refunds')}</p>
        </div>
      </details>
    </Panel>
  );
}

/* ---------- Loading ---------- */

function HeadingSkeleton({ withDescription }: { withDescription?: boolean }) {
  return (
    <div className="space-y-2" aria-hidden>
      <Skeleton className="h-6 w-48" />
      {withDescription ? <Skeleton className="h-4 w-72 max-w-full" /> : null}
    </div>
  );
}

export function NextPaymentSkeleton() {
  return (
    <div className="space-y-3" aria-hidden>
      <HeadingSkeleton />
      <div className="space-y-3 rounded-lg border border-eleva-neutral-200 p-4 sm:p-6">
        <Skeleton className="h-9 w-40" />
        <Skeleton className="h-4 w-64 max-w-full" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
    </div>
  );
}

export function EarningsBucketsSkeleton() {
  return (
    <div className="space-y-4" aria-hidden>
      <div className="space-y-2">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-4 w-64 max-w-full" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="space-y-2 rounded-lg border border-eleva-neutral-200 p-4">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-7 w-24" />
            <Skeleton className="h-3 w-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** A section heading over a list (Coming up, Paid, All activity, Clients). */
export function EarningsListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-hidden>
      <HeadingSkeleton withDescription />
      <div className="divide-y divide-eleva-neutral-200 rounded-lg border border-eleva-neutral-200">
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className="flex items-center justify-between gap-4 px-4 py-3">
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="h-3 w-1/2" />
            </div>
            <div className="space-y-2">
              <Skeleton className="ml-auto h-4 w-16" />
              <Skeleton className="h-3 w-24" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
