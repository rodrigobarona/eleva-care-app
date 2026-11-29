import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { generateCustomerId } from '@/lib/utils/customerUtils';
import type {
  EarningsPayoutGroup,
  EarningsRecord,
  EarningsSummary,
  NextPayment,
} from '@/server/earnings';
import { Banknote, CalendarClock, ChevronRight, Landmark, Package, Send } from 'lucide-react';
import type { getTranslations } from 'next-intl/server';
import Link from 'next/link';

import type { EarningsFormatter } from './earnings-format';

export type EarningsTranslator = Awaited<ReturnType<typeof getTranslations<'earnings'>>>;

type SectionProps = {
  t: EarningsTranslator;
  fmt: EarningsFormatter;
};

const MAX_NEXT_PAYMENT_NAMES = 4;

function ClientName({ record, userId }: { record: EarningsRecord; userId: string }) {
  if (!record.customerEmail) return <>{record.customerName}</>;
  return (
    <Link
      href={`/appointments/patients/${generateCustomerId(userId, record.customerEmail)}`}
      className="underline-offset-4 hover:underline"
    >
      {record.customerName}
    </Link>
  );
}

export function serviceLabel(record: EarningsRecord, t: EarningsTranslator) {
  return (
    record.serviceName ??
    (record.sourceType === 'pack' ? t('types.defaultPack') : t('types.defaultService'))
  );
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
      <Card className="border-dashed">
        <CardContent className="flex items-start gap-3 p-5">
          <Landmark className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
          <div>
            <p className="font-medium">{t('next.none')}</p>
            <p className="mt-1 text-sm text-muted-foreground">{t('next.noneHint')}</p>
          </div>
        </CardContent>
      </Card>
    );
  }

  const records = nextPayment.recordIds
    .map((id) => recordsById[id])
    .filter((record): record is EarningsRecord => Boolean(record));
  const shown = records.slice(0, MAX_NEXT_PAYMENT_NAMES);
  const bankBy = nextPayment.bankBy ? fmt.bankDay(nextPayment.bankBy) : null;

  return (
    <Card className="border-green-200 bg-green-50/60">
      <CardContent className="space-y-3 p-5">
        <div className="flex items-center gap-2 text-sm font-medium text-green-800">
          {nextPayment.kind === 'on_the_way' ? (
            <Send className="size-4" aria-hidden />
          ) : (
            <CalendarClock className="size-4" aria-hidden />
          )}
          {t('next.title')}
        </div>
        <div>
          <p className="text-3xl font-bold tabular-nums tracking-tight">
            {fmt.money(nextPayment.amount, nextPayment.currency)}
          </p>
          {bankBy && (
            <p className="mt-1 text-sm font-medium">
              {nextPayment.kind === 'on_the_way'
                ? t('next.onTheWay', { date: bankBy })
                : t('next.estimated', { date: bankBy })}
            </p>
          )}
        </div>
        {records.length > 0 && (
          <div className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground">
              {t('next.sessions', { count: records.length })}
            </span>
            {': '}
            {shown.map((record, index) => (
              <span key={record.id}>
                {index > 0 && ', '}
                <ClientName record={record} userId={userId} />
                {record.sessionStartTime && ` (${fmt.day(record.sessionStartTime)})`}
              </span>
            ))}
            {records.length > shown.length &&
              ` ${t('next.more', { count: records.length - shown.length })}`}
          </div>
        )}
        {nextPayment.otherAmount > 0 && (
          <p className="text-sm text-muted-foreground">
            {t('next.other', { amount: fmt.money(nextPayment.otherAmount, nextPayment.currency) })}
          </p>
        )}
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {bankAccountLast4 && (
            <span>{t('next.toAccount', { last4: `··${bankAccountLast4}` })}</span>
          )}
          {nextPayment.kind === 'estimated' && <span>{t('next.estimateNote')}</span>}
        </div>
      </CardContent>
    </Card>
  );
}

export function EarningsBuckets({
  summary,
  periodLabel,
  feePercent,
  t,
  fmt,
}: SectionProps & { summary: EarningsSummary; periodLabel: string; feePercent: number }) {
  const buckets = [
    {
      key: 'waiting',
      icon: CalendarClock,
      amount: summary.scheduledAmount + summary.availableAmount,
      className: 'text-amber-600',
    },
    { key: 'onTheWay', icon: Send, amount: summary.onTheWayAmount, className: 'text-sky-600' },
    { key: 'inBank', icon: Landmark, amount: summary.paidOutAmount, className: 'text-green-600' },
    { key: 'packs', icon: Package, amount: summary.packSalesAmount, className: 'text-violet-600' },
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
        <p className="text-sm text-muted-foreground" id="earnings-period-total">
          {t('period.earned', { period: periodLabel })}
        </p>
        <p className="text-4xl font-bold tabular-nums tracking-tight">
          {fmt.money(summary.netAmount)}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('period.counts', {
            sessions: summary.totalSessions,
            packs: summary.totalPackSales,
            clients: summary.totalCustomers,
          })}
          {' · '}
          {t('period.clientPaid', {
            gross: fmt.money(summary.grossAmount),
            fee: fmt.money(summary.platformFeeAmount),
            percent: feePercent,
          })}
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {buckets.map(({ key, icon: Icon, amount, className }) => (
          <Card key={key}>
            <CardContent className="space-y-1 p-4">
              <div className="flex items-center gap-2 text-sm font-medium">
                <Icon className={`size-4 ${className}`} aria-hidden />
                {t(`buckets.${key}.title`)}
              </div>
              <p className="text-2xl font-semibold tabular-nums">{fmt.money(amount)}</p>
              <p className="text-xs text-muted-foreground">{t(`buckets.${key}.description`)}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <p className="text-xs text-muted-foreground">
        {t('period.addsUp', { total: fmt.money(summary.netAmount) })}
        {notCounted.length > 0 && ` ${t('notCounted.title')} ${notCounted.join(' · ')}.`}
      </p>
    </section>
  );
}

export function ComingUpList({
  records,
  userId,
  t,
  fmt,
}: SectionProps & { records: EarningsRecord[]; userId: string }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{t('comingUp.title')}</CardTitle>
        <CardDescription>{t('comingUp.description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {records.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t('comingUp.empty')}</p>
        ) : (
          records.map((record) => (
            <div
              key={record.id}
              className="flex flex-col gap-2 rounded-md border px-3 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  <ClientName record={record} userId={userId} />
                  <span className="font-normal text-muted-foreground">
                    {' · '}
                    {serviceLabel(record, t)}
                  </span>
                </p>
                <p className="text-xs text-muted-foreground">
                  {record.sessionStartTime &&
                    t('comingUp.session', { date: fmt.sessionTime(record.sessionStartTime) })}
                  {' · '}
                  {t('comingUp.breakdown', {
                    gross: fmt.money(record.grossAmount, record.currency),
                    fee: fmt.money(record.platformFeeAmount, record.currency),
                  })}
                </p>
              </div>
              <div className="shrink-0 sm:text-right">
                <p className="font-semibold tabular-nums">
                  {fmt.money(record.netAmount, record.currency)}
                </p>
                <p className="text-xs text-muted-foreground">{bankLine(record, { t, fmt })}</p>
              </div>
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}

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
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{t('paid.title')}</CardTitle>
        <CardDescription>{t('paid.description', { period: periodLabel })}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!hasStripeAccount ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t('noStripeAccount')}</p>
        ) : !stripeAvailable ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t('paid.unavailable')}</p>
        ) : payouts.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {t('paid.empty', { period: periodLabel })}
          </p>
        ) : (
          payouts.map((payout) => {
            const sessions = payout.recordIds
              .map((id) => recordsById[id])
              .filter((record): record is EarningsRecord => Boolean(record));
            const failed = payout.status === 'failed';
            const arrived = payout.status === 'paid';
            const statusKey = (['paid', 'in_transit', 'pending', 'failed'] as const).find(
              (key) => key === payout.status,
            );

            return (
              <div key={payout.id} className="rounded-md border text-sm">
                <div className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <div className="flex items-center gap-3">
                    <Banknote className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <div>
                      <p className="font-semibold tabular-nums">
                        {fmt.money(payout.amount, payout.currency)}
                      </p>
                      <p className="text-xs text-muted-foreground">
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
                    <Badge
                      variant="outline"
                      className={
                        failed
                          ? 'bg-red-50 text-red-700'
                          : arrived
                            ? 'bg-green-50 text-green-700'
                            : 'bg-sky-50 text-sky-700'
                      }
                    >
                      {t(`paid.status.${statusKey}`)}
                    </Badge>
                  )}
                </div>
                {(sessions.length > 0 || payout.otherAmount > 0) && (
                  <div className="space-y-1 border-t bg-muted/30 px-3 py-2">
                    {sessions.map((record) => (
                      <div
                        key={record.id}
                        className="flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="font-medium">
                            <ClientName record={record} userId={userId} />
                          </span>
                          <span className="text-muted-foreground">
                            {' · '}
                            {serviceLabel(record, t)}
                            {record.sessionStartTime && ` · ${fmt.day(record.sessionStartTime)}`}
                          </span>
                        </span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">
                          {fmt.money(record.netAmount, record.currency)}
                        </span>
                      </div>
                    ))}
                    {payout.otherAmount > 0 && (
                      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span>{t('paid.other')}</span>
                        <span className="tabular-nums">
                          {fmt.money(payout.otherAmount, payout.currency)}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </CardContent>
    </Card>
  );
}

export function HowYouGetPaid({
  feePercent,
  clearingDays,
  t,
}: Pick<SectionProps, 't'> & { feePercent: number; clearingDays: number }) {
  const steps = ['pay', 'fee', 'release', 'bank'] as const;

  return (
    <Card id="how-you-get-paid">
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 p-5 font-medium [&::-webkit-details-marker]:hidden">
          {t('howItWorks.title')}
          <ChevronRight
            className="size-4 text-muted-foreground transition-transform group-open:rotate-90"
            aria-hidden
          />
        </summary>
        <div className="space-y-4 px-5 pb-5">
          <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {steps.map((step, index) => (
              <li key={step} className="rounded-md border p-3">
                <p className="text-xs font-medium text-muted-foreground">{index + 1}</p>
                <p className="text-sm font-medium">
                  {t(`howItWorks.steps.${step}.title`, { percent: feePercent })}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t(`howItWorks.steps.${step}.description`, {
                    percent: feePercent,
                    expertPercent: 100 - feePercent,
                    days: clearingDays,
                  })}
                </p>
              </li>
            ))}
          </ol>
          <p className="text-xs text-muted-foreground">
            {t('howItWorks.packs', { percent: feePercent })}
          </p>
          <p className="text-xs text-muted-foreground">{t('howItWorks.refunds')}</p>
        </div>
      </details>
    </Card>
  );
}
