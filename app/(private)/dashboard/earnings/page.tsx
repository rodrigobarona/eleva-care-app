import { createEarningsFormatter } from '@/components/features/earnings/earnings-format';
import { EarningsChart } from '@/components/features/earnings/EarningsChart';
import { EarningsFilters } from '@/components/features/earnings/EarningsFilters';
import {
  ComingUpList,
  EarningsBuckets,
  HowYouGetPaid,
  NextPaymentCard,
  PayoutHistory,
  serviceLabel,
} from '@/components/features/earnings/EarningsSections';
import { EarningsStatusBadge } from '@/components/features/earnings/EarningsStatusBadge';
import { StripeConnectWidgets } from '@/components/features/earnings/StripeConnectWidgets';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { DEFAULT_COUNTRY, getMinimumPayoutDelay, STRIPE_CONFIG } from '@/config/stripe';
import { isExpert } from '@/lib/auth/roles.server';
import { defaultLocale, type Locale, locales } from '@/lib/i18n/routing';
import { generateCustomerId } from '@/lib/utils/customerUtils';
import { getExpertEarningsDashboardData } from '@/server/earnings';
import { auth } from '@clerk/nextjs/server';
import { getTranslations } from 'next-intl/server';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { redirect } from 'next/navigation';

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

/** Same locale the private layout uses (ELEVA_LOCALE cookie). */
async function getDashboardLocale(): Promise<Locale> {
  const cookieLocale = (await cookies()).get('ELEVA_LOCALE')?.value;
  return locales.includes(cookieLocale as Locale) ? (cookieLocale as Locale) : defaultLocale;
}

export default async function EarningsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const resolvedSearchParams = await searchParams;
  const { userId } = await auth();

  if (!userId) {
    redirect(`${process.env.NEXT_PUBLIC_CLERK_UNAUTHORIZED_URL}`);
  }

  if (!(await isExpert())) {
    redirect(`${process.env.NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL}`);
  }

  const year = parseYear(resolvedSearchParams.year);
  const month = parseMonth(resolvedSearchParams.month);
  const [locale, data] = await Promise.all([
    getDashboardLocale(),
    getExpertEarningsDashboardData({ clerkUserId: userId, year, month }),
  ]);
  const t = await getTranslations({ locale, namespace: 'earnings' });

  const currency = data.periodSummary.currency;
  const fmt = createEarningsFormatter({ locale, timeZone: data.timezone, currency });
  const periodLabel = fmt.period(year, month);
  const feePercent = Math.round(STRIPE_CONFIG.PLATFORM_FEE_PERCENTAGE * 100);
  const clearingDays = getMinimumPayoutDelay(DEFAULT_COUNTRY);
  const sectionProps = { t, fmt };
  const hasStripeAccount = Boolean(data.connectAccountId);
  const stripeAvailable = hasStripeAccount && !data.stripeUnavailable;

  return (
    <div className="container max-w-5xl space-y-6 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
          <EarningsFilters
            selectedYear={year}
            selectedMonth={month}
            availableYears={buildAvailableYears(year)}
          />
        </div>
        <div className="flex gap-3 text-xs text-muted-foreground">
          <a href="#how-you-get-paid" className="underline-offset-4 hover:underline">
            {t('links.howYouGetPaid')}
          </a>
          <Link href="/account/billing" className="underline-offset-4 hover:underline">
            {t('links.payoutSetup')}
          </Link>
          <Link href="/appointments" className="underline-offset-4 hover:underline">
            {t('links.bookings')}
          </Link>
        </div>
      </div>

      {!data.connectAccountId && (
        <Alert>
          <AlertDescription>{t('noStripeAccount')}</AlertDescription>
        </Alert>
      )}
      {data.stripeUnavailable && (
        <Alert variant="destructive">
          <AlertDescription>{t('stripeUnavailable')}</AlertDescription>
        </Alert>
      )}

      <NextPaymentCard
        nextPayment={data.nextPayment}
        recordsById={data.recordsById}
        bankAccountLast4={data.bankAccountLast4}
        userId={userId}
        {...sectionProps}
      />

      <EarningsBuckets
        summary={data.periodSummary}
        periodLabel={periodLabel}
        feePercent={feePercent}
        {...sectionProps}
      />

      <Tabs defaultValue="coming-up" className="space-y-6">
        <TabsList className="h-auto flex-wrap">
          <TabsTrigger value="coming-up">{t('tabs.comingUp')}</TabsTrigger>
          <TabsTrigger value="paid">{t('tabs.paid')}</TabsTrigger>
          <TabsTrigger value="activity">{t('tabs.activity')}</TabsTrigger>
          <TabsTrigger value="clients">{t('tabs.clients')}</TabsTrigger>
        </TabsList>

        <TabsContent value="coming-up">
          <ComingUpList records={data.upcomingRecords} userId={userId} {...sectionProps} />
        </TabsContent>

        <TabsContent value="paid">
          <PayoutHistory
            payouts={data.payoutHistory}
            recordsById={data.recordsById}
            periodLabel={periodLabel}
            hasStripeAccount={hasStripeAccount}
            stripeAvailable={stripeAvailable}
            userId={userId}
            {...sectionProps}
          />
        </TabsContent>

        <TabsContent value="activity" className="space-y-6">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">{t('activity.chartTitle', { year })}</CardTitle>
              <CardDescription>{t('activity.chartDescription')}</CardDescription>
            </CardHeader>
            <CardContent>
              <EarningsChart data={data.monthlySeries} currency={currency} year={year} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">{t('activity.ledgerTitle')}</CardTitle>
              <CardDescription>
                {t('activity.ledgerDescription', { period: periodLabel })}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {data.earningsLedger.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  {t('activity.empty')}
                </p>
              ) : (
                <TooltipProvider>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('activity.columns.date')}</TableHead>
                        <TableHead>{t('activity.columns.description')}</TableHead>
                        <TableHead className="text-right">
                          {t('activity.columns.clientPaid')}
                        </TableHead>
                        <TableHead className="text-right">
                          {t('activity.columns.youEarn')}
                        </TableHead>
                        <TableHead className="text-right">{t('activity.columns.status')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.earningsLedger.map((entry) => (
                        <TableRow key={entry.id} className="align-top">
                          <TableCell className="whitespace-nowrap text-sm">
                            {entry.sourceType === 'session' && entry.sessionStartTime ? (
                              <>
                                <p className="font-medium">
                                  {fmt.sessionTime(entry.sessionStartTime)}
                                </p>
                                <p className="text-xs text-muted-foreground">
                                  {t('activity.booked', { date: fmt.day(entry.paidAt) })}
                                </p>
                                {entry.bankDate && entry.statusGroup !== 'issue' && (
                                  <p className="text-xs text-muted-foreground">
                                    {entry.bankDateIsEstimate
                                      ? t('activity.bankBy', { date: fmt.bankDay(entry.bankDate) })
                                      : t('activity.inBankOn', {
                                          date: fmt.bankDay(entry.bankDate),
                                        })}
                                  </p>
                                )}
                              </>
                            ) : (
                              <p className="font-medium">
                                {t('activity.purchased', { date: fmt.day(entry.paidAt) })}
                              </p>
                            )}
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <Badge
                                variant="outline"
                                className={
                                  entry.sourceType === 'pack'
                                    ? 'bg-violet-50 text-violet-700'
                                    : 'bg-muted text-muted-foreground'
                                }
                              >
                                {entry.sourceType === 'pack' ? t('types.pack') : t('types.session')}
                              </Badge>
                              <div className="min-w-0">
                                <p className="truncate text-sm font-medium">
                                  {entry.customerEmail ? (
                                    <Link
                                      href={`/appointments/patients/${generateCustomerId(userId, entry.customerEmail)}`}
                                      className="underline-offset-4 hover:underline"
                                    >
                                      {entry.customerName}
                                    </Link>
                                  ) : (
                                    entry.customerName
                                  )}
                                </p>
                                <p className="truncate text-xs text-muted-foreground">
                                  {serviceLabel(entry, t)}
                                </p>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="text-right text-sm tabular-nums">
                            {fmt.money(entry.grossAmount, entry.currency)}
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
                              </TooltipContent>
                            </Tooltip>
                          </TableCell>
                          <TableCell className="text-right">
                            <EarningsStatusBadge
                              statusGroup={entry.statusGroup}
                              label={t(`status.${entry.statusGroup}`)}
                            />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TooltipProvider>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">{t('activity.stripeTitle')}</CardTitle>
              <CardDescription>{t('activity.stripeDescription')}</CardDescription>
            </CardHeader>
            <CardContent>
              <StripeConnectWidgets enabled={Boolean(data.connectAccountId)} />
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="clients">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">
                {t('clients.title', { period: periodLabel })}
              </CardTitle>
              <CardDescription>{t('clients.description')}</CardDescription>
            </CardHeader>
            <CardContent>
              {data.customerBreakdown.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  {t('clients.empty')}
                </p>
              ) : (
                <TooltipProvider>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('clients.columns.client')}</TableHead>
                        <TableHead className="text-right">{t('clients.columns.items')}</TableHead>
                        <TableHead className="text-right">
                          {t('clients.columns.clientPaid')}
                        </TableHead>
                        <TableHead className="text-right">{t('clients.columns.youEarn')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.customerBreakdown.map((customer) => (
                        <TableRow key={customer.customerEmail || customer.customerName}>
                          <TableCell>
                            <p className="font-medium">
                              {customer.customerEmail ? (
                                <Link
                                  href={`/appointments/patients/${generateCustomerId(userId, customer.customerEmail)}`}
                                  className="underline-offset-4 hover:underline"
                                >
                                  {customer.customerName}
                                </Link>
                              ) : (
                                customer.customerName
                              )}
                            </p>
                            <p className="text-xs text-muted-foreground">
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
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <HowYouGetPaid feePercent={feePercent} clearingDays={clearingDays} t={t} />
    </div>
  );
}
