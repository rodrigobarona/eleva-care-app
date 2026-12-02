import { STRIPE_CONFIG } from '@/config/stripe';
import { db } from '@/drizzle/db';
import {
  ExpertBillingProfileTable,
  PackPurchaseTable,
  PaymentTransferTable,
  PlatformFeeInvoiceTable,
  SessionPackTable,
} from '@/drizzle/schema';
import { getToconlineConfig } from '@/lib/integrations/toconline/config';
import {
  getCustomer,
  listDocumentSeries,
  listReceipts,
  listSalesDocuments,
} from '@/lib/integrations/toconline/read';
import { normalizeTaxId } from '@/lib/invoicing/billing-profile';
import { eq, inArray, sql } from 'drizzle-orm';
import Stripe from 'stripe';

import {
  type ImportPlan,
  planFeeInvoiceImport,
  type ResolvedDocument,
  type StripeIds,
  stripeIdsOnDocument,
} from './import-plan';

/**
 * Reads Eleva's fee invoices from TOConline and stores them in the app, each
 * attached to its session or pack sale, so experts can download them. It
 * only reads from TOConline and Stripe, and only writes to the two invoicing
 * tables. Safe to run again: invoices already stored are updated in place,
 * and details an expert or admin has entered are never overwritten.
 */

export type ImportResult = {
  applied: boolean;
  /** Invoices found in the TOConline series. */
  found: number;
  /** Not stored before this run. */
  added: number;
  forSessions: number;
  forPacks: number;
  /** Stored, but not matched to a session or pack sale. */
  unlinked: string[];
  skipped: ImportPlan['skipped'];
  warnings: string[];
  /** Invoice details copied from TOConline for experts who had none. */
  profilesAdded: number;
};

/** The two Stripe lookups the import needs; null when Stripe doesn't know the id. */
export type StripeLookup = {
  /** The PaymentIntent a charge belongs to. */
  intentOfCharge(chargeId: string): Promise<string | null>;
  /** The charge that paid a PaymentIntent. */
  chargeOfIntent(paymentIntentId: string): Promise<string | null>;
};

function idOf(value: string | { id: string } | null | undefined): string | null {
  return typeof value === 'string' ? value : (value?.id ?? null);
}

function stripeLookup(): StripeLookup {
  let client: Stripe | null = null;
  const stripe = () =>
    (client ??= new Stripe(process.env.STRIPE_SECRET_KEY ?? '', {
      apiVersion: STRIPE_CONFIG.API_VERSION as Stripe.LatestApiVersion,
    }));
  // An id Stripe doesn't know leaves the invoice unlinked; anything else stops the run.
  const orNull = async (lookup: () => Promise<string | null>) => {
    try {
      return await lookup();
    } catch (error) {
      if (error instanceof Stripe.errors.StripeInvalidRequestError && error.statusCode === 404) {
        return null;
      }
      throw error;
    }
  };
  return {
    intentOfCharge: (chargeId) =>
      orNull(async () => idOf((await stripe().charges.retrieve(chargeId)).payment_intent)),
    chargeOfIntent: (paymentIntentId) =>
      orNull(async () =>
        idOf((await stripe().paymentIntents.retrieve(paymentIntentId)).latest_charge),
      ),
  };
}

/** The charge and PaymentIntent an invoice was issued for, as far as Stripe confirms them. */
async function resolveStripeIds(
  document: { externalReference: string; lineDescriptions: string[] },
  manualLink: string | undefined,
  stripe: StripeLookup,
): Promise<StripeIds> {
  const fromCharge = async (chargeId: string): Promise<StripeIds> => {
    const paymentIntentId = await stripe.intentOfCharge(chargeId);
    return { chargeId: paymentIntentId ? chargeId : null, paymentIntentId };
  };
  const fromIntent = async (paymentIntentId: string): Promise<StripeIds> => ({
    chargeId: await stripe.chargeOfIntent(paymentIntentId),
    paymentIntentId,
  });

  if (manualLink) {
    return manualLink.startsWith('pi_') ? fromIntent(manualLink) : fromCharge(manualLink);
  }
  const { reference, lines } = stripeIdsOnDocument(document);
  if (reference.chargeId) return fromCharge(reference.chargeId);
  if (reference.paymentIntentId) return fromIntent(reference.paymentIntentId);
  if (lines.paymentIntentId) return fromIntent(lines.paymentIntentId);
  if (lines.chargeId) return fromCharge(lines.chargeId);
  return { chargeId: null, paymentIntentId: null };
}

export async function runFeeInvoiceImport({
  apply,
  links = {},
  stripe = stripeLookup(),
}: {
  apply: boolean;
  /**
   * Invoice number → Stripe charge or PaymentIntent id, for an invoice that
   * names no usable id (e.g. `{ 'FT ELEVA/5': 'ch_…' }`).
   */
  links?: Record<string, string>;
  stripe?: StripeLookup;
}): Promise<ImportResult> {
  const { seriesPrefix } = getToconlineConfig();
  const [found, series, stored] = await Promise.all([
    listSalesDocuments(seriesPrefix),
    listDocumentSeries(seriesPrefix),
    db
      .select({
        toconlineDocumentId: PlatformFeeInvoiceTable.toconlineDocumentId,
        toconlineCustomerId: PlatformFeeInvoiceTable.toconlineCustomerId,
        expertClerkUserId: PlatformFeeInvoiceTable.expertClerkUserId,
        paymentTransferId: PlatformFeeInvoiceTable.paymentTransferId,
        packPurchaseId: PlatformFeeInvoiceTable.packPurchaseId,
        stripeChargeId: PlatformFeeInvoiceTable.stripeChargeId,
        stripePaymentIntentId: PlatformFeeInvoiceTable.stripePaymentIntentId,
      })
      .from(PlatformFeeInvoiceTable),
  ]);
  const storedByDocument = new Map(stored.map((row) => [row.toconlineDocumentId, row]));

  const receiptSeries = series.find(
    (item) => item.prefix === seriesPrefix && item.documentType === 'RC' && item.active,
  );
  const receiptNumbers = new Map(
    (receiptSeries ? await listReceipts(receiptSeries.id) : []).map((receipt) => [
      receipt.id,
      receipt.documentNo,
    ]),
  );

  const documents: ResolvedDocument[] = [];
  for (const document of found) {
    const known = storedByDocument.get(document.id);
    const manualLink = links[document.documentNo];
    // Only invoices not resolved on an earlier run (or linked by hand now) need Stripe.
    let ids: StripeIds = {
      chargeId: known?.stripeChargeId ?? null,
      paymentIntentId: known?.stripePaymentIntentId ?? null,
    };
    if (document.documentType === 'FT' && (manualLink || !ids.paymentIntentId)) {
      ids = await resolveStripeIds(document, manualLink, stripe);
    }
    const receiptId = document.receiptIds[0];
    documents.push({
      ...document,
      ...ids,
      receiptNo: (receiptId && receiptNumbers.get(receiptId)) || null,
    });
  }

  const intentIds = [...new Set(documents.flatMap((document) => document.paymentIntentId ?? []))];
  const [transfers, packs] =
    intentIds.length === 0
      ? [[], []]
      : await Promise.all([
          db
            .select({
              id: PaymentTransferTable.id,
              paymentIntentId: PaymentTransferTable.paymentIntentId,
              expertClerkUserId: PaymentTransferTable.expertClerkUserId,
            })
            .from(PaymentTransferTable)
            .where(inArray(PaymentTransferTable.paymentIntentId, intentIds)),
          // Older purchases don't name the expert; the pack they bought does.
          db
            .select({
              id: PackPurchaseTable.id,
              paymentIntentId: PackPurchaseTable.stripePaymentIntentId,
              expertClerkUserId: sql<
                string | null
              >`coalesce(${PackPurchaseTable.expertClerkUserId}, ${SessionPackTable.clerkUserId})`,
            })
            .from(PackPurchaseTable)
            .leftJoin(SessionPackTable, eq(SessionPackTable.id, PackPurchaseTable.packId))
            .where(inArray(PackPurchaseTable.stripePaymentIntentId, intentIds)),
        ]);

  const plan = planFeeInvoiceImport({ documents, transfers, packs, stored });

  if (apply) {
    // In invoice order, so a voided invoice frees its session before the
    // replacement takes it.
    for (const invoice of plan.invoices) {
      await db
        .insert(PlatformFeeInvoiceTable)
        .values({ ...invoice, origin: 'import' })
        .onConflictDoUpdate({
          target: PlatformFeeInvoiceTable.toconlineDocumentId,
          set: { ...invoice, updatedAt: new Date() },
        });
    }
  }

  const profilesAdded = await addMissingBillingProfiles(plan, apply);

  return {
    applied: apply,
    found: found.filter((document) => document.documentType === 'FT').length,
    added: plan.added,
    forSessions: plan.invoices.filter((invoice) => invoice.paymentTransferId !== null).length,
    forPacks: plan.invoices.filter((invoice) => invoice.packPurchaseId !== null).length,
    unlinked: plan.invoices
      .filter(
        (invoice) =>
          invoice.status === 'issued' &&
          invoice.paymentTransferId === null &&
          invoice.packPurchaseId === null,
      )
      .map((invoice) => invoice.toconlineDocumentNo),
    skipped: plan.skipped,
    warnings: plan.warnings,
    profilesAdded,
  };
}

/**
 * Experts already invoiced have their details in TOConline. Copies them for
 * every expert who has none in the app yet, as `pending`: an admin still
 * confirms them. Returns how many were (or would be) added.
 */
async function addMissingBillingProfiles(plan: ImportPlan, apply: boolean): Promise<number> {
  // An expert invoiced under two customers keeps the one used most recently.
  const customerByExpert = new Map<string, string>();
  for (const invoice of plan.invoices) {
    if (invoice.toconlineCustomerId) {
      customerByExpert.set(invoice.expertClerkUserId, invoice.toconlineCustomerId);
    }
  }
  if (customerByExpert.size === 0) return 0;

  const existing = await db
    .select({ clerkUserId: ExpertBillingProfileTable.clerkUserId })
    .from(ExpertBillingProfileTable)
    .where(inArray(ExpertBillingProfileTable.clerkUserId, [...customerByExpert.keys()]));
  const haveProfile = new Set(existing.map((row) => row.clerkUserId));

  let added = 0;
  for (const [clerkUserId, customerId] of customerByExpert) {
    if (haveProfile.has(clerkUserId)) continue;
    const customer = await getCustomer(customerId);
    if (!customer) continue;
    added += 1;
    if (!apply) continue;
    await db
      .insert(ExpertBillingProfileTable)
      .values({
        clerkUserId,
        legalName: customer.businessName,
        taxId: normalizeTaxId(customer.taxId),
        addressLine: customer.addressLine,
        postcode: customer.postcode,
        city: customer.city,
        // Kept as TOConline has it: an unsupported or empty country shows as
        // incomplete, and can't be confirmed until someone corrects it.
        country: customer.country,
        invoiceEmail: customer.email,
        toconlineCustomerId: customer.id,
        status: 'pending',
        source: 'toconline',
      })
      .onConflictDoNothing({ target: ExpertBillingProfileTable.clerkUserId });
  }
  return added;
}
