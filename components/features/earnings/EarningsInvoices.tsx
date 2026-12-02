import {
  FeeInvoiceTable,
  type FeeInvoiceTableRow,
} from '@/components/features/invoicing/FeeInvoiceTable';
import { InvoiceDownloadButton } from '@/components/features/invoicing/InvoiceDownloadButton';
import { EmptyState, ErrorState, Panel, SectionHeading } from '@/components/shared/page';
import type { EarningsRecord } from '@/server/earnings';
import type { FeeInvoice, FeeInvoiceLinks } from '@/server/invoicing/invoices';
import { ReceiptText } from 'lucide-react';

import type { EarningsFormatter } from './earnings-format';
import { type EarningsTranslator } from './EarningsSections';

type Props = { t: EarningsTranslator; fmt: EarningsFormatter };

function toRow(invoice: FeeInvoice, { t, fmt }: Props): FeeInvoiceTableRow {
  const { subject } = invoice;
  let title = t('invoices.serviceFee');
  let detail: string | null = null;
  if (subject.kind === 'session') {
    title =
      [subject.clientName, subject.serviceName].filter(Boolean).join(' · ') ||
      t('types.defaultService');
    detail = t('invoices.sessionOn', { date: fmt.sessionTime(subject.sessionStartTime) });
  } else if (subject.kind === 'pack') {
    title =
      [subject.clientName, subject.packName].filter(Boolean).join(' · ') || t('invoices.packSale');
    detail = t('invoices.packOn', { date: fmt.day(subject.purchasedAt) });
  }

  return {
    id: invoice.id,
    number: invoice.number,
    date: fmt.calendarDay(invoice.invoiceDate),
    title,
    detail,
    net: fmt.money(invoice.netAmount, invoice.currency),
    vat: fmt.money(invoice.vatAmount, invoice.currency),
    total: fmt.money(invoice.grossAmount, invoice.currency),
    receiptNumber: invoice.receiptNumber,
  };
}

/** Earnings → Invoices: Eleva's service-fee invoices dated in the period. */
export async function EarningsInvoices({
  invoices,
  periodLabel,
  t,
  fmt,
}: Props & {
  /** Null when they couldn't be loaded. */
  invoices: Promise<FeeInvoice[] | null>;
  periodLabel: string;
}) {
  const list = await invoices;
  if (!list) return <ErrorState title={t('invoices.loadError')} />;

  // Amounts in different currencies can't be added into one total.
  const oneCurrency = new Set(list.map((invoice) => invoice.currency)).size === 1;
  const total = list.reduce((sum, invoice) => sum + invoice.grossAmount, 0);

  return (
    <section aria-labelledby="earnings-invoices" className="space-y-3">
      <SectionHeading
        id="earnings-invoices"
        title={t('invoices.title')}
        description={t('invoices.description', { period: periodLabel })}
      />
      {list.length === 0 ? (
        <EmptyState
          icon={ReceiptText}
          title={t('invoices.empty', { period: periodLabel })}
          description={t('invoices.emptyDescription')}
        />
      ) : (
        <>
          <p className="text-sm text-eleva-neutral-900/70">
            {oneCurrency
              ? t('invoices.summary', {
                  count: list.length,
                  amount: fmt.money(total, list[0].currency),
                })
              : t('invoices.summaryCount', { count: list.length })}
          </p>
          <Panel className="overflow-x-auto p-0 sm:p-0">
            <FeeInvoiceTable
              rows={list.map((invoice) => toRow(invoice, { t, fmt }))}
              labels={{
                columns: {
                  number: t('invoices.columns.number'),
                  date: t('invoices.columns.date'),
                  subject: t('invoices.columns.subject'),
                  net: t('invoices.columns.net'),
                  vat: t('invoices.columns.vat'),
                  total: t('invoices.columns.total'),
                  receipt: t('invoices.columns.receipt'),
                },
                receipt: t('invoices.receipt'),
                download: (number) => t('invoices.download', { number }),
                downloadReceipt: (number) => t('invoices.downloadReceipt', { number }),
                downloadError: t('invoices.downloadError'),
              }}
            />
          </Panel>
        </>
      )}
    </section>
  );
}

/** The invoice of one session or pack sale, as a download link; nothing when it has none. */
export function RecordInvoiceLink({
  record,
  links,
  t,
}: {
  record: Pick<EarningsRecord, 'transferId' | 'packPurchaseId'>;
  links: FeeInvoiceLinks;
  t: EarningsTranslator;
}) {
  const link =
    (record.transferId !== null ? links.byTransferId[record.transferId] : undefined) ??
    (record.packPurchaseId ? links.byPackPurchaseId[record.packPurchaseId] : undefined);
  if (!link) return null;

  return (
    <InvoiceDownloadButton
      invoiceId={link.id}
      label={link.number}
      ariaLabel={t('invoices.download', { number: link.number })}
      errorMessage={t('invoices.downloadError')}
      className="text-xs"
    />
  );
}
