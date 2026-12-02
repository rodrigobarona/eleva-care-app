import { StatusBadge } from '@/components/shared/page';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

import { InvoiceDownloadButton } from './InvoiceDownloadButton';

/** One invoice, already formatted for the reader's language. */
export type FeeInvoiceTableRow = {
  id: string;
  number: string;
  date: string;
  /** Who or what the fee was charged on, e.g. "Ana M. · Pelvic health consult". */
  title: string;
  /** e.g. "Session on 3 Dec 2026". */
  detail: string | null;
  /** Admin list only. */
  expertName?: string;
  net: string;
  vat: string;
  total: string;
  /** Null when the invoice has no receipt. */
  receiptNumber: string | null;
  /** Things worth a second look, e.g. "Voided". */
  warnings?: string[];
};

export type FeeInvoiceTableLabels = {
  columns: {
    number: string;
    date: string;
    expert?: string;
    subject: string;
    net: string;
    vat: string;
    total: string;
    receipt: string;
  };
  /** Text of the receipt link when the receipt's number is unknown. */
  receipt: string;
  download: (number: string) => string;
  downloadReceipt: (number: string) => string;
  downloadError: string;
};

/** "FT ELEVA/90" on one line: the number is what people look for. */
export function FeeInvoiceTable({
  rows,
  labels,
}: {
  rows: FeeInvoiceTableRow[];
  labels: FeeInvoiceTableLabels;
}) {
  const showExpert = Boolean(labels.columns.expert);

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{labels.columns.number}</TableHead>
          <TableHead>{labels.columns.date}</TableHead>
          {showExpert && <TableHead>{labels.columns.expert}</TableHead>}
          <TableHead>{labels.columns.subject}</TableHead>
          <TableHead className="text-right">{labels.columns.net}</TableHead>
          <TableHead className="text-right">{labels.columns.vat}</TableHead>
          <TableHead className="text-right">{labels.columns.total}</TableHead>
          <TableHead>{labels.columns.receipt}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.id} className="align-top">
            <TableCell className="whitespace-nowrap">
              <InvoiceDownloadButton
                invoiceId={row.id}
                label={row.number}
                ariaLabel={labels.download(row.number)}
                errorMessage={labels.downloadError}
              />
              {row.warnings?.map((warning) => (
                <StatusBadge key={warning} tone="warning" className="mt-1 flex w-fit">
                  {warning}
                </StatusBadge>
              ))}
            </TableCell>
            <TableCell className="whitespace-nowrap text-sm">{row.date}</TableCell>
            {showExpert && <TableCell className="text-sm">{row.expertName}</TableCell>}
            <TableCell>
              <p className="text-sm font-medium text-eleva-neutral-900">{row.title}</p>
              {row.detail && <p className="text-xs text-eleva-neutral-900/60">{row.detail}</p>}
            </TableCell>
            <TableCell className="text-right text-sm tabular-nums">{row.net}</TableCell>
            <TableCell className="text-right text-sm tabular-nums">{row.vat}</TableCell>
            <TableCell className="text-right text-sm font-medium tabular-nums">
              {row.total}
            </TableCell>
            <TableCell className="whitespace-nowrap">
              {row.receiptNumber !== null && (
                <InvoiceDownloadButton
                  invoiceId={row.id}
                  kind="receipt"
                  label={row.receiptNumber || labels.receipt}
                  ariaLabel={labels.downloadReceipt(row.receiptNumber || labels.receipt)}
                  errorMessage={labels.downloadError}
                  className="font-normal"
                />
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/**
 * A stored invoice date (YYYY-MM-DD) as a moment that falls on that calendar
 * day in every timezone the app is used in.
 */
export function invoiceDay(date: string): Date {
  return new Date(`${date}T12:00:00Z`);
}
