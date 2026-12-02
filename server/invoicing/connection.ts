import { db } from '@/drizzle/db';
import { PlatformFeeInvoiceTable } from '@/drizzle/schema';
import {
  getToconlineConfig,
  ToconlineError,
  type ToconlineErrorKind,
} from '@/lib/integrations/toconline/config';
import {
  listDocumentSeries,
  listServices,
  listTaxes,
  type ToconlineSeries,
} from '@/lib/integrations/toconline/read';
import { count, like } from 'drizzle-orm';

/**
 * Checks, with read-only calls, that TOConline is reachable and holds what
 * the fee invoices need: the invoice, receipt and credit-note series, the
 * 23% tax and the service item.
 */

/** Code of the service item used on fee invoices. */
export const FEE_SERVICE_CODE = 'ELEVA';
/** Normal Portuguese VAT rate, the one used on every fee invoice so far. */
export const FEE_TAX = { code: 'NOR', region: 'PT', percentage: 23 } as const;

export type SeriesCheck = {
  found: boolean;
  /** Registered with the tax authority, so documents can be issued in it. */
  registered: boolean;
  lastNumber: number;
};

export type ConnectionCheck =
  | { ok: false; error: ToconlineErrorKind | 'unknown' }
  | {
      ok: true;
      seriesPrefix: string;
      invoiceSeries: SeriesCheck;
      receiptSeries: SeriesCheck;
      creditNoteSeries: SeriesCheck;
      taxFound: boolean;
      serviceFound: boolean;
      /**
       * Invoices the app holds, voided ones included: the series' last number
       * counts those too.
       */
      storedInvoices: number;
    };

function seriesCheck(series: ToconlineSeries[], documentType: string): SeriesCheck {
  const match = series.find((item) => item.documentType === documentType && item.active);
  return {
    found: Boolean(match),
    registered: match?.atStatus === 'active',
    lastNumber: match?.lastNumber ?? 0,
  };
}

export async function checkToconlineConnection(): Promise<ConnectionCheck> {
  try {
    const { seriesPrefix } = getToconlineConfig();
    const [series, taxes, services, [stored]] = await Promise.all([
      listDocumentSeries(seriesPrefix),
      listTaxes({ code: FEE_TAX.code, region: FEE_TAX.region }),
      listServices(),
      // Invoices of this series only: a row from another series must not
      // make a missing one look present.
      db
        .select({ value: count() })
        .from(PlatformFeeInvoiceTable)
        .where(like(PlatformFeeInvoiceTable.toconlineDocumentNo, `FT ${seriesPrefix}/%`)),
    ]);
    const ownSeries = series.filter((item) => item.prefix === seriesPrefix);

    return {
      ok: true,
      seriesPrefix,
      invoiceSeries: seriesCheck(ownSeries, 'FT'),
      receiptSeries: seriesCheck(ownSeries, 'RC'),
      creditNoteSeries: seriesCheck(ownSeries, 'NC'),
      taxFound: taxes.some((tax) => !tax.expired && tax.percentage === FEE_TAX.percentage),
      serviceFound: services.some((service) => service.code === FEE_SERVICE_CODE && service.active),
      storedInvoices: stored?.value ?? 0,
    };
  } catch (error) {
    if (error instanceof ToconlineError) return { ok: false, error: error.kind };
    console.error('[invoicing] TOConline connection check failed', error);
    return { ok: false, error: 'unknown' };
  }
}
