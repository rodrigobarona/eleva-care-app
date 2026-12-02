import { db } from '@/drizzle/db';
import {
  PackPurchaseTable,
  PaymentTransferTable,
  PlatformFeeInvoiceTable,
  ProfileTable,
  UserTable,
} from '@/drizzle/schema';
import type { FeeInvoiceStatus } from '@/lib/invoicing/billing-profile';
import { and, eq, gte, lt } from 'drizzle-orm';

/**
 * Eleva's service-fee invoices as the app shows them: the expert's own list
 * (Earnings → Invoices), the small link on each session record, and the
 * admin list.
 */

export type FeeInvoice = {
  id: string;
  /** e.g. "FT ELEVA/90". */
  number: string;
  /** YYYY-MM-DD. */
  invoiceDate: string;
  currency: string;
  grossAmount: number;
  netAmount: number;
  vatAmount: number;
  status: FeeInvoiceStatus;
  /** e.g. "RC ELEVA/90"; null when the invoice has no receipt yet. */
  receiptNumber: string | null;
  reportedToTaxAuthority: boolean;
  /** What the fee was charged on. */
  subject:
    | { kind: 'session'; clientName: string; serviceName: string | null; sessionStartTime: Date }
    | { kind: 'pack'; clientName: string; packName: string | null; purchasedAt: Date }
    | { kind: 'unlinked' };
};

const invoiceColumns = {
  id: PlatformFeeInvoiceTable.id,
  number: PlatformFeeInvoiceTable.toconlineDocumentNo,
  invoiceDate: PlatformFeeInvoiceTable.invoiceDate,
  currency: PlatformFeeInvoiceTable.currency,
  grossAmount: PlatformFeeInvoiceTable.grossAmount,
  netAmount: PlatformFeeInvoiceTable.netAmount,
  vatAmount: PlatformFeeInvoiceTable.vatAmount,
  status: PlatformFeeInvoiceTable.status,
  receiptId: PlatformFeeInvoiceTable.toconlineReceiptId,
  receiptNumber: PlatformFeeInvoiceTable.toconlineReceiptNo,
  atStatus: PlatformFeeInvoiceTable.atStatus,
  transferId: PlatformFeeInvoiceTable.paymentTransferId,
  sessionClient: PaymentTransferTable.guestName,
  sessionService: PaymentTransferTable.serviceName,
  sessionStartTime: PaymentTransferTable.sessionStartTime,
  packId: PlatformFeeInvoiceTable.packPurchaseId,
  packBuyerName: PackPurchaseTable.buyerName,
  packBuyerEmail: PackPurchaseTable.buyerEmail,
  packName: PackPurchaseTable.packNameSnapshot,
  packPurchasedAt: PackPurchaseTable.createdAt,
};

function invoiceQuery() {
  return db
    .select(invoiceColumns)
    .from(PlatformFeeInvoiceTable)
    .leftJoin(
      PaymentTransferTable,
      eq(PaymentTransferTable.id, PlatformFeeInvoiceTable.paymentTransferId),
    )
    .leftJoin(PackPurchaseTable, eq(PackPurchaseTable.id, PlatformFeeInvoiceTable.packPurchaseId));
}

type InvoiceRow = Awaited<ReturnType<typeof invoiceQuery>>[number];

function subjectOf(row: InvoiceRow): FeeInvoice['subject'] {
  if (row.transferId !== null && row.sessionStartTime) {
    return {
      kind: 'session',
      clientName: row.sessionClient ?? '',
      serviceName: row.sessionService || null,
      sessionStartTime: row.sessionStartTime,
    };
  }
  if (row.packId !== null && row.packPurchasedAt) {
    return {
      kind: 'pack',
      clientName: row.packBuyerName || row.packBuyerEmail || '',
      packName: row.packName || null,
      purchasedAt: row.packPurchasedAt,
    };
  }
  return { kind: 'unlinked' };
}

function toFeeInvoice(row: InvoiceRow): FeeInvoice {
  return {
    id: row.id,
    number: row.number,
    invoiceDate: row.invoiceDate,
    currency: row.currency,
    grossAmount: row.grossAmount,
    netAmount: row.netAmount,
    vatAmount: row.vatAmount,
    status: row.status,
    // A receipt can be downloaded with its id alone; its number is only a label.
    receiptNumber: row.receiptId ? row.receiptNumber || '' : null,
    reportedToTaxAuthority: row.atStatus === 'success',
    subject: subjectOf(row),
  };
}

/** First day of a month and of the next one, as YYYY-MM-DD. */
function periodBounds(year: number, month: number | null): [string, string] {
  const pad = (value: number) => `${value}`.padStart(2, '0');
  if (month === null) return [`${year}-01-01`, `${year + 1}-01-01`];
  return month === 12
    ? [`${year}-12-01`, `${year + 1}-01-01`]
    : [`${year}-${pad(month)}-01`, `${year}-${pad(month + 1)}-01`];
}

/** An expert's invoices dated in a year (or one month of it), newest first. */
export async function listExpertFeeInvoices(
  clerkUserId: string,
  { year, month }: { year: number; month: number | null },
): Promise<FeeInvoice[]> {
  const [from, until] = periodBounds(year, month);
  const rows = await invoiceQuery().where(
    and(
      eq(PlatformFeeInvoiceTable.expertClerkUserId, clerkUserId),
      eq(PlatformFeeInvoiceTable.status, 'issued'),
      gte(PlatformFeeInvoiceTable.invoiceDate, from),
      lt(PlatformFeeInvoiceTable.invoiceDate, until),
    ),
  );
  return sortNewestFirst(rows.map(toFeeInvoice));
}

/** "FT ELEVA/12" → 12. */
function sequenceOf(number: string): number {
  const match = /(\d+)\s*$/.exec(number);
  return match ? Number(match[1]) : 0;
}

/** By date, then by invoice number: many invoices share a date. */
function sortNewestFirst<Invoice extends { invoiceDate: string; number: string }>(
  invoices: Invoice[],
): Invoice[] {
  return [...invoices].sort(
    (left, right) =>
      right.invoiceDate.localeCompare(left.invoiceDate) ||
      sequenceOf(right.number) - sequenceOf(left.number),
  );
}

/** The invoice of a session or pack sale, as shown on its record. */
export type FeeInvoiceLink = { id: string; number: string };

export type FeeInvoiceLinks = {
  byTransferId: Record<number, FeeInvoiceLink>;
  byPackPurchaseId: Record<string, FeeInvoiceLink>;
};

export const NO_FEE_INVOICE_LINKS: FeeInvoiceLinks = { byTransferId: {}, byPackPurchaseId: {} };

/** Every issued invoice of an expert, keyed by the record it belongs to. */
export async function getFeeInvoiceLinks(clerkUserId: string): Promise<FeeInvoiceLinks> {
  const rows = await db
    .select({
      id: PlatformFeeInvoiceTable.id,
      number: PlatformFeeInvoiceTable.toconlineDocumentNo,
      transferId: PlatformFeeInvoiceTable.paymentTransferId,
      packId: PlatformFeeInvoiceTable.packPurchaseId,
    })
    .from(PlatformFeeInvoiceTable)
    .where(
      and(
        eq(PlatformFeeInvoiceTable.expertClerkUserId, clerkUserId),
        eq(PlatformFeeInvoiceTable.status, 'issued'),
      ),
    );

  const links: FeeInvoiceLinks = { byTransferId: {}, byPackPurchaseId: {} };
  for (const row of rows) {
    const link = { id: row.id, number: row.number };
    if (row.transferId !== null) links.byTransferId[row.transferId] = link;
    if (row.packId !== null) links.byPackPurchaseId[row.packId] = link;
  }
  return links;
}

export type AdminFeeInvoice = FeeInvoice & { expertName: string };

/** Every stored invoice, newest first, with the expert it was issued to. */
export async function listFeeInvoicesForAdmin(): Promise<AdminFeeInvoice[]> {
  const rows = await db
    .select({
      ...invoiceColumns,
      expertEmail: UserTable.email,
      expertFirstName: ProfileTable.firstName,
      expertLastName: ProfileTable.lastName,
    })
    .from(PlatformFeeInvoiceTable)
    .leftJoin(
      PaymentTransferTable,
      eq(PaymentTransferTable.id, PlatformFeeInvoiceTable.paymentTransferId),
    )
    .leftJoin(PackPurchaseTable, eq(PackPurchaseTable.id, PlatformFeeInvoiceTable.packPurchaseId))
    .leftJoin(UserTable, eq(UserTable.clerkUserId, PlatformFeeInvoiceTable.expertClerkUserId))
    .leftJoin(
      ProfileTable,
      eq(ProfileTable.clerkUserId, PlatformFeeInvoiceTable.expertClerkUserId),
    );

  return sortNewestFirst(
    rows.map((row) => ({
      ...toFeeInvoice(row),
      expertName:
        [row.expertFirstName, row.expertLastName].filter(Boolean).join(' ') ||
        row.expertEmail ||
        '',
    })),
  );
}

/** What the download route needs to check access and fetch the file. */
export type DownloadableFeeInvoice = {
  id: string;
  expertClerkUserId: string;
  status: FeeInvoiceStatus;
  toconlineDocumentId: string;
  toconlineDocumentNo: string;
  toconlineReceiptId: string | null;
  toconlineReceiptNo: string | null;
};

export async function getDownloadableFeeInvoice(
  id: string,
): Promise<DownloadableFeeInvoice | null> {
  const [row] = await db
    .select({
      id: PlatformFeeInvoiceTable.id,
      expertClerkUserId: PlatformFeeInvoiceTable.expertClerkUserId,
      status: PlatformFeeInvoiceTable.status,
      toconlineDocumentId: PlatformFeeInvoiceTable.toconlineDocumentId,
      toconlineDocumentNo: PlatformFeeInvoiceTable.toconlineDocumentNo,
      toconlineReceiptId: PlatformFeeInvoiceTable.toconlineReceiptId,
      toconlineReceiptNo: PlatformFeeInvoiceTable.toconlineReceiptNo,
    })
    .from(PlatformFeeInvoiceTable)
    .where(eq(PlatformFeeInvoiceTable.id, id))
    .limit(1);
  return row ?? null;
}
