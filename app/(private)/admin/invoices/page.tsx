import {
  FeeInvoiceTable,
  type FeeInvoiceTableRow,
} from '@/components/features/invoicing/FeeInvoiceTable';
import {
  Callout,
  EmptyState,
  ErrorState,
  ListSkeleton,
  Panel,
  PanelRow,
  SectionHeading,
  StatusBadge,
  type StatusTone,
} from '@/components/shared/page';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { getIntlLocale } from '@/lib/i18n/utils';
import { formatCurrency } from '@/lib/utils/formatters';
import {
  type AdminBillingProfile,
  listBillingProfilesForAdmin,
} from '@/server/invoicing/billing-profiles';
import { checkToconlineConnection, type SeriesCheck } from '@/server/invoicing/connection';
import { type AdminFeeInvoice, listFeeInvoicesForAdmin } from '@/server/invoicing/invoices';
import { ReceiptText } from 'lucide-react';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { type ReactNode, Suspense } from 'react';

import { requireAdmin } from '../require-admin';
import { ConfirmDetailsButton, SyncInvoicesButton } from './invoice-actions';

export const dynamic = 'force-dynamic';
/** "Read from TOConline" runs as a server action of this page. */
export const maxDuration = 120;

/** Sessions are shown in the time of the company that issues the invoices. */
const ADMIN_TIME_ZONE = 'Europe/Lisbon';

type Translator = Awaited<ReturnType<typeof getTranslations<'app.admin.invoices'>>>;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations({
    locale: await getPrivateLocale(),
    namespace: 'app.admin.invoices',
  });
  return { title: t('metaTitle') };
}

function CheckRow({
  label,
  tone,
  children,
}: {
  label: string;
  tone: StatusTone;
  children: ReactNode;
}) {
  return (
    <PanelRow className="flex-wrap justify-between gap-x-4 gap-y-1">
      <span className="text-sm text-eleva-neutral-900">{label}</span>
      <StatusBadge tone={tone}>{children}</StatusBadge>
    </PanelRow>
  );
}

function SeriesRow({ label, series, t }: { label: string; series: SeriesCheck; t: Translator }) {
  if (!series.found) {
    return (
      <CheckRow label={label} tone="danger">
        {t('connection.seriesMissing')}
      </CheckRow>
    );
  }
  return series.registered ? (
    <CheckRow label={label} tone="success">
      {t('connection.seriesReady', { number: series.lastNumber })}
    </CheckRow>
  ) : (
    <CheckRow label={label} tone="danger">
      {t('connection.seriesNotRegistered')}
    </CheckRow>
  );
}

/** What TOConline holds for the fee invoices, read when the page loads. */
async function ConnectionPanel({ t }: { t: Translator }) {
  const check = await checkToconlineConnection();
  if (!check.ok) {
    return (
      <Panel variant="list">
        <PanelRow className="flex-wrap justify-between gap-x-4 gap-y-1">
          <span className="text-sm text-eleva-neutral-900">
            {t(`connection.errors.${check.error}`)}
          </span>
          <StatusBadge tone="danger">{t('connection.notConnected')}</StatusBadge>
        </PanelRow>
      </Panel>
    );
  }

  const found = (value: boolean) => (value ? t('connection.found') : t('connection.missing'));
  const tone = (value: boolean): StatusTone => (value ? 'success' : 'danger');
  const prefix = check.seriesPrefix;
  const total = check.invoiceSeries.lastNumber;
  const upToDate = check.storedInvoices >= total;

  return (
    <Panel variant="list">
      <CheckRow label={t('connection.status')} tone="success">
        {t('connection.connected')}
      </CheckRow>
      <SeriesRow
        label={t('connection.invoiceSeries', { prefix })}
        series={check.invoiceSeries}
        t={t}
      />
      <SeriesRow
        label={t('connection.receiptSeries', { prefix })}
        series={check.receiptSeries}
        t={t}
      />
      <SeriesRow
        label={t('connection.creditNoteSeries', { prefix })}
        series={check.creditNoteSeries}
        t={t}
      />
      <CheckRow label={t('connection.tax')} tone={tone(check.taxFound)}>
        {found(check.taxFound)}
      </CheckRow>
      <CheckRow label={t('connection.service')} tone={tone(check.serviceFound)}>
        {found(check.serviceFound)}
      </CheckRow>
      <CheckRow
        label={`${t('connection.stored')}: ${t('connection.storedValue', { stored: check.storedInvoices, total })}`}
        tone={upToDate ? 'success' : 'warning'}
      >
        {upToDate ? t('connection.upToDate') : t('connection.behind')}
      </CheckRow>
    </Panel>
  );
}

type DetailsStatus = 'missing' | 'incomplete' | 'pending' | 'confirmed';
const DETAILS_TONES: Record<DetailsStatus, StatusTone> = {
  missing: 'neutral',
  incomplete: 'danger',
  pending: 'warning',
  confirmed: 'success',
};

function detailsStatus(profile: AdminBillingProfile['profile']): DetailsStatus {
  if (!profile) return 'missing';
  if (!profile.complete) return 'incomplete';
  return profile.status;
}

function DetailsRow({
  expert,
  countryName,
  t,
}: {
  expert: AdminBillingProfile;
  countryName: (code: string) => string;
  t: Translator;
}) {
  const { profile } = expert;
  const status = detailsStatus(profile);
  const address = profile
    ? [
        profile.addressLine,
        [profile.postcode, profile.city].filter(Boolean).join(' '),
        profile.country && countryName(profile.country),
      ]
        .filter(Boolean)
        .join(', ')
    : '';

  return (
    <PanelRow className="flex-col items-stretch gap-3 sm:flex-row sm:items-start">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm font-medium text-eleva-neutral-900">{expert.expertName}</p>
        <p className="break-all text-xs text-eleva-neutral-900/60">{expert.expertEmail}</p>
        {profile && (
          <div className="space-y-0.5 pt-1 text-sm text-eleva-neutral-900/80">
            <p>
              {[profile.legalName, profile.taxId && t('details.taxId', { value: profile.taxId })]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {address && <p>{address}</p>}
            {profile.invoiceEmail && (
              <p className="break-all">
                {t('details.invoicesTo', { email: profile.invoiceEmail })}
              </p>
            )}
            <p className="text-xs text-eleva-neutral-900/60">
              {[
                t(`details.source.${profile.source}`),
                profile.toconlineCustomerId &&
                  t('details.customer', { id: profile.toconlineCustomerId }),
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <StatusBadge tone={DETAILS_TONES[status]}>{t(`details.status.${status}`)}</StatusBadge>
        {profile && status === 'pending' && (
          <ConfirmDetailsButton
            clerkUserId={expert.clerkUserId}
            expertName={expert.expertName}
            seenAt={profile.updatedAt.toISOString()}
          />
        )}
      </div>
    </PanelRow>
  );
}

export default async function AdminInvoicesPage() {
  await requireAdmin();
  const locale = await getPrivateLocale();
  const t = await getTranslations({ locale, namespace: 'app.admin.invoices' });

  const loaded = await Promise.all([listBillingProfilesForAdmin(), listFeeInvoicesForAdmin()]).then(
    ([experts, invoices]) => ({ experts, invoices }),
    (error: unknown) => {
      console.error('Error loading invoices:', error);
      return null;
    },
  );
  if (!loaded) return <ErrorState title={t('loadError')} />;
  const { experts, invoices } = loaded;

  const intlLocale = getIntlLocale(locale);
  const day = new Intl.DateTimeFormat(intlLocale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: ADMIN_TIME_ZONE,
  });
  // An invoice date is a calendar day: the same whatever the timezone.
  const calendarDay = new Intl.DateTimeFormat(intlLocale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const sessionTime = new Intl.DateTimeFormat(intlLocale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: ADMIN_TIME_ZONE,
  });
  const regionNames = new Intl.DisplayNames([intlLocale], { type: 'region' });
  const countryName = (code: string) => {
    try {
      return regionNames.of(code) ?? code;
    } catch {
      return code;
    }
  };
  const money = (amount: number, currency: string) => formatCurrency(amount, currency, intlLocale);

  const toRow = (invoice: AdminFeeInvoice): FeeInvoiceTableRow => {
    const { subject } = invoice;
    let title = t('list.notMatched');
    let detail: string | null = null;
    if (subject.kind === 'session') {
      title = [subject.clientName, subject.serviceName].filter(Boolean).join(' · ');
      detail = t('list.sessionOn', { date: sessionTime.format(subject.sessionStartTime) });
    } else if (subject.kind === 'pack') {
      title =
        [subject.clientName, subject.packName].filter(Boolean).join(' · ') || t('list.packSale');
      detail = t('list.packOn', { date: day.format(subject.purchasedAt) });
    }
    return {
      id: invoice.id,
      number: invoice.number,
      date: calendarDay.format(new Date(`${invoice.invoiceDate}T00:00:00Z`)),
      expertName: invoice.expertName,
      title,
      detail,
      net: money(invoice.netAmount, invoice.currency),
      vat: money(invoice.vatAmount, invoice.currency),
      total: money(invoice.grossAmount, invoice.currency),
      receiptNumber: invoice.receiptNumber,
      warnings: [
        invoice.status === 'voided' && t('list.voided'),
        invoice.status === 'issued' && !invoice.reportedToTaxAuthority && t('list.notReported'),
      ].filter((warning): warning is string => Boolean(warning)),
    };
  };

  const issued = invoices.filter((invoice) => invoice.status === 'issued');
  const issuedTotal = issued.reduce((sum, invoice) => sum + invoice.grossAmount, 0);
  // Amounts in different currencies can't be added into one total.
  const oneCurrency = new Set(issued.map((invoice) => invoice.currency)).size === 1;

  return (
    <div className="space-y-10">
      <Callout tone="info" title={t('readOnly.title')}>
        {t('readOnly.body')}
      </Callout>

      <section aria-labelledby="invoices-connection" className="space-y-3">
        <SectionHeading
          id="invoices-connection"
          title={t('connection.title')}
          description={t('connection.description')}
          actions={<SyncInvoicesButton />}
        />
        <Suspense fallback={<ListSkeleton rows={6} />}>
          <ConnectionPanel t={t} />
        </Suspense>
      </section>

      <section aria-labelledby="invoices-details" className="space-y-3">
        <SectionHeading
          id="invoices-details"
          title={t('details.title')}
          description={t('details.description')}
        />
        {experts.length === 0 ? (
          <EmptyState title={t('details.empty')} />
        ) : (
          <Panel variant="list">
            {experts.map((expert) => (
              <DetailsRow
                key={expert.clerkUserId}
                expert={expert}
                countryName={countryName}
                t={t}
              />
            ))}
          </Panel>
        )}
      </section>

      <section aria-labelledby="invoices-list" className="space-y-3">
        <SectionHeading
          id="invoices-list"
          title={t('list.title')}
          description={
            issued.length === 0
              ? undefined
              : oneCurrency
                ? t('list.summary', {
                    count: issued.length,
                    amount: money(issuedTotal, issued[0].currency),
                  })
                : t('list.summaryCount', { count: issued.length })
          }
        />
        {invoices.length === 0 ? (
          <EmptyState
            icon={ReceiptText}
            title={t('list.empty')}
            description={t('list.emptyDescription')}
          />
        ) : (
          <Panel className="overflow-x-auto p-0 sm:p-0">
            <FeeInvoiceTable
              rows={invoices.map(toRow)}
              labels={{
                columns: {
                  number: t('list.columns.number'),
                  date: t('list.columns.date'),
                  expert: t('list.columns.expert'),
                  subject: t('list.columns.subject'),
                  net: t('list.columns.net'),
                  vat: t('list.columns.vat'),
                  total: t('list.columns.total'),
                  receipt: t('list.columns.receipt'),
                },
                receipt: t('list.receipt'),
                download: (number) => t('list.download', { number }),
                downloadReceipt: (number) => t('list.downloadReceipt', { number }),
                downloadError: t('list.downloadError'),
              }}
            />
          </Panel>
        )}
      </section>
    </div>
  );
}
