import { createEarningsFormatter } from '@/components/features/earnings/earnings-format';
import { EarningsChart } from '@/components/features/earnings/EarningsChart';
import {
  EarningsFilters,
  EarningsFiltersProvider,
  EarningsPendingArea,
} from '@/components/features/earnings/EarningsFilters';
import { EarningsInvoices } from '@/components/features/earnings/EarningsInvoices';
import {
  ActivityLedger,
  ClientsBreakdown,
  ComingUpList,
  EarningsBuckets,
  EarningsBucketsSkeleton,
  EarningsListSkeleton,
  type EarningsTranslator,
  HowYouGetPaid,
  NextPaymentCard,
  NextPaymentSkeleton,
  PayoutHistory,
} from '@/components/features/earnings/EarningsSections';
import { DatabaseThenLive, EarningsData } from '@/components/features/earnings/EarningsStream';
import { StripeConnectWidgets } from '@/components/features/earnings/StripeConnectWidgets';
import {
  BlockSkeleton,
  Callout,
  PageContainer,
  PageHeader,
  Panel,
  SectionHeading,
} from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DEFAULT_COUNTRY, getMinimumPayoutDelay, STRIPE_CONFIG } from '@/config/stripe';
import { isExpert } from '@/lib/auth/roles.server';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { cn } from '@/lib/utils';
import { type ExpertEarningsDashboardData, loadExpertEarningsDashboard } from '@/server/earnings';
import {
  type FeeInvoiceLinks,
  getFeeInvoiceLinks,
  listExpertFeeInvoices,
  NO_FEE_INVOICE_LINKS,
} from '@/server/invoicing/invoices';
import { auth } from '@clerk/nextjs/server';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { type ComponentProps, Suspense } from 'react';

export const dynamic = 'force-dynamic';

function parseYear(value: string | string[] | undefined) {
  const currentYear = new Date().getUTCFullYear();
  const raw = Array.isArray(value) ? value[0] : value;
  const parsed = Number.parseInt(raw || '', 10);

  if (Number.isNaN(parsed)) {
    return currentYear;
  }

  return Math.min(Math.max(parsed, 2024), currentYear + 1);
}

function parseMonth(value: string | string[] | undefined) {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) {
    return null;
  }

  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed) || parsed < 1 || parsed > 12) {
    return null;
  }

  return parsed;
}

function buildAvailableYears(selectedYear: number) {
  const currentYear = new Date().getUTCFullYear();
  const years = new Set<number>([
    currentYear,
    currentYear - 1,
    currentYear - 2,
    currentYear - 3,
    selectedYear,
  ]);
  return [...years].filter((year) => year >= 2024).toSorted((left, right) => right - left);
}

/** Underline tabs, like PageTabs, for sections that switch in place. */
const TAB_LIST_CLASS =
  'h-auto w-full justify-start overflow-x-auto rounded-none border-b border-eleva-neutral-200 bg-transparent p-0 text-eleva-neutral-900/50';
const TAB_TRIGGER_CLASS = cn(
  '-mb-px shrink-0 rounded-none border-b-2 border-transparent px-4 py-3 font-medium shadow-none transition-colors',
  'hover:border-eleva-neutral-900/25 hover:text-eleva-neutral-900',
  'focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-eleva-primary/40 focus-visible:ring-offset-0',
  'data-[state=active]:border-eleva-primary data-[state=active]:bg-transparent data-[state=active]:text-eleva-primary data-[state=active]:shadow-none',
);

type ViewContext = { t: EarningsTranslator; locale: string; year: number; month: number | null };

/** Formatter and period label for one view of the data. */
function formatting(data: ExpertEarningsDashboardData, { locale, year, month }: ViewContext) {
  const fmt = createEarningsFormatter({
    locale,
    timeZone: data.timezone,
    currency: data.periodSummary.currency,
  });
  return { fmt, periodLabel: fmt.period(year, month) };
}

function AccountNotices({ data, view }: { data: ExpertEarningsDashboardData; view: ViewContext }) {
  const { t } = view;
  if (!data.connectAccountId) {
    return (
      <Callout
        tone="warning"
        action={
          <Button asChild size="sm" variant="outline">
            <Link href="/account/billing">{t('links.payoutSetup')}</Link>
          </Button>
        }
      >
        {t('noStripeAccount')}
      </Callout>
    );
  }
  if (data.stripeUnavailable) {
    return <Callout tone="danger">{t('stripeUnavailable')}</Callout>;
  }
  // A refund took back money already paid out: Stripe recovers it from the
  // next earnings (or the bank account).
  const balance = data.stripeBalance;
  const owed = balance ? -(balance.availableAmount + balance.pendingAmount) : 0;
  if (balance && owed > 0) {
    const { fmt } = formatting(data, view);
    return (
      <Callout tone="warning">
        {t('negativeBalance', { amount: fmt.money(owed, balance.currency) })}
      </Callout>
    );
  }
  return null;
}

/** The activity list once the invoice of each record is known. */
async function LedgerWithInvoices({
  links,
  ...ledger
}: Omit<ComponentProps<typeof ActivityLedger>, 'invoiceLinks'> & {
  /** Null when they couldn't be loaded. */
  links: Promise<FeeInvoiceLinks | null>;
}) {
  const invoiceLinks = await links;
  return (
    <div className="space-y-3">
      {/* An empty invoice column must not look like "no invoices". */}
      {!invoiceLinks && <Callout tone="warning">{ledger.t('invoices.loadError')}</Callout>}
      <ActivityLedger {...ledger} invoiceLinks={invoiceLinks ?? NO_FEE_INVOICE_LINKS} />
    </div>
  );
}

export default async function EarningsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const [resolvedSearchParams, { userId }] = await Promise.all([searchParams, auth()]);

  if (!userId) {
    redirect(`${process.env.NEXT_PUBLIC_CLERK_UNAUTHORIZED_URL}`);
  }

  const [expert, locale] = await Promise.all([isExpert(), getPrivateLocale()]);
  if (!expert) {
    redirect(`${process.env.NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL}`);
  }

  const year = parseYear(resolvedSearchParams.year);
  const month = parseMonth(resolvedSearchParams.month);
  // Starts the database queries and the Stripe calls together; nothing on
  // the page waits for them except the sections that show their data.
  const { database, live } = loadExpertEarningsDashboard({ clerkUserId: userId, year, month });
  // Eleva's fee invoices load on their own: a failure only affects their tab
  // and the invoice column, never the earnings themselves.
  const invoices = listExpertFeeInvoices(userId, { year, month }).catch((error: unknown) => {
    console.error('Error loading fee invoices:', error);
    return null;
  });
  const invoiceLinks = getFeeInvoiceLinks(userId).catch((error: unknown) => {
    console.error('Error loading fee invoice links:', error);
    return null;
  });
  const t = await getTranslations({ locale, namespace: 'earnings' });

  const view: ViewContext = { t, locale, year, month };
  const feePercent = Math.round(STRIPE_CONFIG.PLATFORM_FEE_PERCENTAGE * 100);
  const clearingDays = getMinimumPayoutDelay(DEFAULT_COUNTRY);
  // New Suspense boundaries per period, so changing the period shows the
  // skeletons instead of holding the old figures until Stripe answers.
  const periodKey = `${year}-${month ?? 'all'}`;

  return (
    <EarningsFiltersProvider>
      <PageContainer>
        <PageHeader
          title={t('title')}
          description={t('description')}
          actions={
            <div className="flex flex-col items-start gap-2 sm:items-end">
              <EarningsFilters
                selectedYear={year}
                selectedMonth={month}
                availableYears={buildAvailableYears(year)}
              />
              <nav
                aria-label={t('links.label')}
                className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-eleva-neutral-900/60"
              >
                <a href="#how-you-get-paid" className="underline-offset-4 hover:underline">
                  {t('links.howYouGetPaid')}
                </a>
                <Link href="/account/billing" className="underline-offset-4 hover:underline">
                  {t('links.payoutSetup')}
                </Link>
                <Link href="/appointments" className="underline-offset-4 hover:underline">
                  {t('links.bookings')}
                </Link>
              </nav>
            </div>
          }
        />

        <EarningsPendingArea className="space-y-8">
          <Suspense key={`notices-${periodKey}`} fallback={null}>
            <DatabaseThenLive
              database={database}
              live={live}
              render={(data) => <AccountNotices data={data} view={view} />}
            />
          </Suspense>

          {/* The next payment needs Stripe's payouts: skeleton until they arrive. */}
          <Suspense key={`next-${periodKey}`} fallback={<NextPaymentSkeleton />}>
            <EarningsData
              data={live}
              render={(data) => (
                <NextPaymentCard
                  nextPayment={data.nextPayment}
                  recordsById={data.recordsById}
                  bankAccountLast4={data.bankAccountLast4}
                  userId={userId}
                  t={t}
                  fmt={formatting(data, view).fmt}
                />
              )}
            />
          </Suspense>

          <Suspense key={`summary-${periodKey}`} fallback={<EarningsBucketsSkeleton />}>
            <DatabaseThenLive
              database={database}
              live={live}
              render={(data) => {
                const { fmt, periodLabel } = formatting(data, view);
                return (
                  <EarningsBuckets
                    summary={data.periodSummary}
                    periodLabel={periodLabel}
                    t={t}
                    fmt={fmt}
                  />
                );
              }}
            />
          </Suspense>

          <Tabs defaultValue="coming-up" className="space-y-6">
            <TabsList className={TAB_LIST_CLASS}>
              <TabsTrigger value="coming-up" className={TAB_TRIGGER_CLASS}>
                {t('tabs.comingUp')}
              </TabsTrigger>
              <TabsTrigger value="paid" className={TAB_TRIGGER_CLASS}>
                {t('tabs.paid')}
              </TabsTrigger>
              <TabsTrigger value="activity" className={TAB_TRIGGER_CLASS}>
                {t('tabs.activity')}
              </TabsTrigger>
              <TabsTrigger value="invoices" className={TAB_TRIGGER_CLASS}>
                {t('tabs.invoices')}
              </TabsTrigger>
              <TabsTrigger value="clients" className={TAB_TRIGGER_CLASS}>
                {t('tabs.clients')}
              </TabsTrigger>
            </TabsList>

            <TabsContent value="coming-up" className="mt-0">
              <Suspense key={`coming-${periodKey}`} fallback={<EarningsListSkeleton />}>
                <DatabaseThenLive
                  database={database}
                  live={live}
                  render={(data) => (
                    <ComingUpList
                      records={data.upcomingRecords}
                      userId={userId}
                      t={t}
                      fmt={formatting(data, view).fmt}
                    />
                  )}
                />
              </Suspense>
            </TabsContent>

            <TabsContent value="paid" className="mt-0">
              {/* Payments to the bank come from Stripe. */}
              <Suspense key={`paid-${periodKey}`} fallback={<EarningsListSkeleton rows={3} />}>
                <EarningsData
                  data={live}
                  render={(data) => {
                    const { fmt, periodLabel } = formatting(data, view);
                    const hasStripeAccount = Boolean(data.connectAccountId);
                    return (
                      <PayoutHistory
                        payouts={data.payoutHistory}
                        recordsById={data.recordsById}
                        periodLabel={periodLabel}
                        hasStripeAccount={hasStripeAccount}
                        stripeAvailable={hasStripeAccount && !data.stripeUnavailable}
                        userId={userId}
                        t={t}
                        fmt={fmt}
                      />
                    );
                  }}
                />
              </Suspense>
            </TabsContent>

            <TabsContent value="activity" className="mt-0 space-y-8">
              <section aria-labelledby="earnings-chart" className="space-y-3">
                <SectionHeading
                  id="earnings-chart"
                  title={t('activity.chartTitle', { year })}
                  description={t('activity.chartDescription')}
                />
                <Panel>
                  <Suspense
                    key={`chart-${periodKey}`}
                    fallback={<BlockSkeleton className="h-[280px]" />}
                  >
                    <DatabaseThenLive
                      database={database}
                      live={live}
                      render={(data) => (
                        <EarningsChart
                          data={data.monthlySeries}
                          currency={data.periodSummary.currency}
                          year={year}
                        />
                      )}
                    />
                  </Suspense>
                </Panel>
              </section>

              <Suspense key={`ledger-${periodKey}`} fallback={<EarningsListSkeleton />}>
                <DatabaseThenLive
                  database={database}
                  live={live}
                  render={(data) => {
                    const { fmt, periodLabel } = formatting(data, view);
                    return (
                      <LedgerWithInvoices
                        entries={data.earningsLedger}
                        periodLabel={periodLabel}
                        userId={userId}
                        links={invoiceLinks}
                        t={t}
                        fmt={fmt}
                      />
                    );
                  }}
                />
              </Suspense>

              <section aria-labelledby="earnings-stripe" className="space-y-3">
                <SectionHeading
                  id="earnings-stripe"
                  title={t('activity.stripeTitle')}
                  description={t('activity.stripeDescription')}
                />
                <Suspense key={`stripe-${periodKey}`} fallback={<BlockSkeleton />}>
                  <EarningsData
                    data={database}
                    render={(data) => (
                      <StripeConnectWidgets enabled={Boolean(data.connectAccountId)} />
                    )}
                  />
                </Suspense>
              </section>
            </TabsContent>

            <TabsContent value="invoices" className="mt-0">
              <Suspense key={`invoices-${periodKey}`} fallback={<EarningsListSkeleton />}>
                <EarningsData
                  data={database}
                  render={(data) => {
                    const { fmt, periodLabel } = formatting(data, view);
                    return (
                      <EarningsInvoices
                        invoices={invoices}
                        periodLabel={periodLabel}
                        t={t}
                        fmt={fmt}
                      />
                    );
                  }}
                />
              </Suspense>
            </TabsContent>

            <TabsContent value="clients" className="mt-0">
              <Suspense key={`clients-${periodKey}`} fallback={<EarningsListSkeleton />}>
                <DatabaseThenLive
                  database={database}
                  live={live}
                  render={(data) => {
                    const { fmt, periodLabel } = formatting(data, view);
                    return (
                      <ClientsBreakdown
                        customers={data.customerBreakdown}
                        periodLabel={periodLabel}
                        userId={userId}
                        t={t}
                        fmt={fmt}
                      />
                    );
                  }}
                />
              </Suspense>
            </TabsContent>
          </Tabs>
        </EarningsPendingArea>

        <HowYouGetPaid feePercent={feePercent} clearingDays={clearingDays} t={t} />
      </PageContainer>
    </EarningsFiltersProvider>
  );
}
