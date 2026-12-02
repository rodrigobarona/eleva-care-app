import {
  TOCONLINE_ISSUED_STATUSES,
  TOCONLINE_STATUS_VOIDED,
  type ToconlineSalesDocument,
} from '@/lib/integrations/toconline/read';
import type { FeeInvoiceStatus } from '@/lib/invoicing/billing-profile';

/**
 * Decides, without touching anything, what the app should store for the fee
 * invoices found in TOConline: which session or pack sale each one belongs
 * to, and which expert it was issued to.
 */

/** A TOConline invoice plus what was resolved for it (Stripe ids, receipt number). */
export type ResolvedDocument = ToconlineSalesDocument & {
  chargeId: string | null;
  paymentIntentId: string | null;
  receiptNo: string | null;
};

export type TransferRef = { id: number; paymentIntentId: string; expertClerkUserId: string };
export type PackRef = {
  id: string;
  paymentIntentId: string | null;
  expertClerkUserId: string | null;
};

/** An invoice the app already holds. */
export type StoredInvoiceRef = {
  toconlineDocumentId: string;
  toconlineCustomerId: string | null;
  expertClerkUserId: string;
  paymentTransferId: number | null;
  packPurchaseId: string | null;
  stripeChargeId: string | null;
};

export type PlannedInvoice = {
  toconlineDocumentId: string;
  toconlineDocumentNo: string;
  toconlineCustomerId: string | null;
  toconlineReceiptId: string | null;
  toconlineReceiptNo: string | null;
  atStatus: string | null;
  expertClerkUserId: string;
  paymentTransferId: number | null;
  packPurchaseId: string | null;
  stripeChargeId: string | null;
  stripePaymentIntentId: string | null;
  currency: string;
  grossAmount: number;
  netAmount: number;
  vatAmount: number;
  invoiceDate: string;
  status: FeeInvoiceStatus;
};

export type SkipReason = 'draft' | 'not_an_invoice' | 'no_amounts' | 'no_expert';

export type ImportPlan = {
  invoices: PlannedInvoice[];
  /** How many of them the app didn't hold yet. */
  added: number;
  skipped: Array<{ documentId: string; documentNo: string; reason: SkipReason }>;
  warnings: string[];
  /**
   * TOConline customer id → the expert it invoices, for customers whose
   * matched invoices all belong to one expert.
   */
  customerExperts: Record<string, string>;
  /** Expert → the TOConline customer their invoice details can be copied from. */
  billingCustomers: Record<string, string>;
};

/** "FT ELEVA/12" → 12, so documents sort in the order they were issued. */
function documentNumber(documentNo: string): number {
  const match = /(\d+)\s*$/.exec(documentNo);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

export function planFeeInvoiceImport({
  documents,
  transfers,
  packs,
  stored,
}: {
  documents: ResolvedDocument[];
  transfers: TransferRef[];
  packs: PackRef[];
  stored: StoredInvoiceRef[];
}): ImportPlan {
  const transferByIntent = new Map(transfers.map((row) => [row.paymentIntentId, row]));
  const packByIntent = new Map(
    packs.flatMap((row) => (row.paymentIntentId ? [[row.paymentIntentId, row] as const] : [])),
  );
  const storedByDocument = new Map(stored.map((row) => [row.toconlineDocumentId, row]));

  const skipped: ImportPlan['skipped'] = [];
  const warnings: string[] = [];

  // Links already held by another stored invoice can't be taken again.
  const transferOwner = new Map<number, string>();
  const packOwner = new Map<string, string>();
  const chargeOwner = new Map<string, string>();
  for (const row of stored) {
    if (row.paymentTransferId !== null)
      transferOwner.set(row.paymentTransferId, row.toconlineDocumentId);
    if (row.packPurchaseId) packOwner.set(row.packPurchaseId, row.toconlineDocumentId);
    if (row.stripeChargeId) chargeOwner.set(row.stripeChargeId, row.toconlineDocumentId);
  }

  /** Frees the links a stored invoice holds, unless another invoice took them since. */
  const release = (previous: StoredInvoiceRef) => {
    const mine = previous.toconlineDocumentId;
    if (
      previous.paymentTransferId !== null &&
      transferOwner.get(previous.paymentTransferId) === mine
    ) {
      transferOwner.delete(previous.paymentTransferId);
    }
    if (previous.packPurchaseId && packOwner.get(previous.packPurchaseId) === mine) {
      packOwner.delete(previous.packPurchaseId);
    }
    if (previous.stripeChargeId && chargeOwner.get(previous.stripeChargeId) === mine) {
      chargeOwner.delete(previous.stripeChargeId);
    }
  };

  // A voided invoice gives its links up for every other invoice, whatever
  // their numbers: its replacement can be an earlier one.
  for (const document of documents) {
    const previous = storedByDocument.get(document.id);
    if (previous && document.status === TOCONLINE_STATUS_VOIDED) release(previous);
  }

  type Draft = Omit<PlannedInvoice, 'expertClerkUserId'> & { expertClerkUserId: string | null };
  /** Invoices whose expert comes from the payment itself, not from an earlier guess. */
  const matchedDocuments = new Set<string>();
  const drafts: Draft[] = [];

  const ordered = [...documents].sort(
    (left, right) => documentNumber(left.documentNo) - documentNumber(right.documentNo),
  );
  for (const document of ordered) {
    const label = document.documentNo || `#${document.id}`;
    if (document.documentType !== 'FT') {
      skipped.push({ documentId: document.id, documentNo: label, reason: 'not_an_invoice' });
      continue;
    }
    const voided = document.status === TOCONLINE_STATUS_VOIDED;
    if (!voided && !TOCONLINE_ISSUED_STATUSES.includes(document.status ?? -1)) {
      skipped.push({ documentId: document.id, documentNo: label, reason: 'draft' });
      continue;
    }
    if (document.grossCents === null || document.netCents === null || document.vatCents === null) {
      skipped.push({ documentId: document.id, documentNo: label, reason: 'no_amounts' });
      continue;
    }

    const previous = storedByDocument.get(document.id);
    // Its own links are free to take again.
    if (previous) release(previous);
    const transfer = document.paymentIntentId
      ? transferByIntent.get(document.paymentIntentId)
      : undefined;
    const pack =
      !transfer && document.paymentIntentId
        ? packByIntent.get(document.paymentIntentId)
        : undefined;

    // A voided invoice keeps no link: the session is free for its replacement.
    let paymentTransferId: number | null = null;
    let packPurchaseId: string | null = null;
    let stripeChargeId: string | null = null;
    if (!voided) {
      if (transfer) {
        const owner = transferOwner.get(transfer.id);
        if (owner && owner !== document.id) {
          warnings.push(`${label}: the session already has another invoice; left unlinked.`);
        } else {
          paymentTransferId = transfer.id;
          transferOwner.set(transfer.id, document.id);
        }
      } else if (pack) {
        const owner = packOwner.get(pack.id);
        if (owner && owner !== document.id) {
          warnings.push(`${label}: the pack sale already has another invoice; left unlinked.`);
        } else {
          packPurchaseId = pack.id;
          packOwner.set(pack.id, document.id);
        }
      }
      if (document.chargeId) {
        const owner = chargeOwner.get(document.chargeId);
        if (owner && owner !== document.id) {
          warnings.push(`${label}: another invoice already uses the same Stripe charge.`);
        } else {
          stripeChargeId = document.chargeId;
          chargeOwner.set(document.chargeId, document.id);
        }
      }
    }

    drafts.push({
      toconlineDocumentId: document.id,
      toconlineDocumentNo: document.documentNo,
      toconlineCustomerId: document.customerId,
      toconlineReceiptId: document.receiptIds[0] ?? null,
      toconlineReceiptNo: document.receiptNo,
      atStatus: document.communicationStatus || null,
      // A stored expert counts only when a payment backed it. One that was
      // inferred from the customer is inferred again below, so it is dropped
      // if that customer has since become shared between experts.
      expertClerkUserId:
        transfer?.expertClerkUserId ??
        pack?.expertClerkUserId ??
        (previous && (previous.paymentTransferId !== null || previous.packPurchaseId)
          ? previous.expertClerkUserId
          : null),
      paymentTransferId,
      packPurchaseId,
      stripeChargeId,
      stripePaymentIntentId: document.paymentIntentId,
      currency: document.currency,
      grossAmount: document.grossCents,
      netAmount: document.netCents,
      vatAmount: document.vatCents,
      invoiceDate: document.date,
      status: voided ? 'voided' : 'issued',
    });
    if ((transfer ?? pack) && !voided) matchedDocuments.add(document.id);
  }

  // A TOConline customer stands for one expert only when every invoice
  // matched to a payment says so. A customer shared by two experts tells
  // nothing about whose an unmatched invoice is.
  const expertsByCustomer = new Map<string, Set<string>>();
  for (const draft of drafts) {
    if (!matchedDocuments.has(draft.toconlineDocumentId)) continue;
    if (!draft.toconlineCustomerId || !draft.expertClerkUserId) continue;
    const experts = expertsByCustomer.get(draft.toconlineCustomerId) ?? new Set<string>();
    experts.add(draft.expertClerkUserId);
    expertsByCustomer.set(draft.toconlineCustomerId, experts);
  }
  const customerExperts: Record<string, string> = {};
  for (const [customerId, experts] of expertsByCustomer) {
    if (experts.size === 1) {
      customerExperts[customerId] = [...experts][0];
    } else {
      warnings.push(
        `TOConline customer ${customerId} has invoices for more than one expert; its unmatched invoices are skipped.`,
      );
    }
  }

  // Whose details to copy from TOConline: the customer of the expert's
  // latest matched invoice.
  const billingCustomers: Record<string, string> = {};
  for (const draft of drafts) {
    const customerId = draft.toconlineCustomerId;
    if (!customerId || !matchedDocuments.has(draft.toconlineDocumentId)) continue;
    if (draft.expertClerkUserId && customerExperts[customerId] === draft.expertClerkUserId) {
      billingCustomers[draft.expertClerkUserId] = customerId;
    }
  }

  const invoices: PlannedInvoice[] = [];
  for (const draft of drafts) {
    const expertClerkUserId =
      draft.expertClerkUserId ??
      (draft.toconlineCustomerId ? customerExperts[draft.toconlineCustomerId] : undefined);
    if (!expertClerkUserId) {
      skipped.push({
        documentId: draft.toconlineDocumentId,
        documentNo: draft.toconlineDocumentNo,
        reason: 'no_expert',
      });
      continue;
    }
    invoices.push({ ...draft, expertClerkUserId });
  }

  return {
    invoices,
    added: invoices.filter((invoice) => !storedByDocument.has(invoice.toconlineDocumentId)).length,
    skipped,
    warnings,
    customerExperts,
    billingCustomers,
  };
}

const PAYMENT_INTENT_ID = /\bpi_[A-Za-z0-9]{8,}\b/;
const CHARGE_ID = /\b(?:ch|py)_[A-Za-z0-9]{8,}\b/;

export type StripeIds = { chargeId: string | null; paymentIntentId: string | null };

function stripeIdsIn(text: string): StripeIds {
  return {
    chargeId: CHARGE_ID.exec(text)?.[0] ?? null,
    paymentIntentId: PAYMENT_INTENT_ID.exec(text)?.[0] ?? null,
  };
}

/**
 * Stripe ids written on an invoice. Since March 2026 the reference field
 * holds the charge the fee was taken from. The first invoices only name the
 * payment in the text of their line, where the `py_` id is the expert's side
 * of the payment, not the charge.
 */
export function stripeIdsOnDocument(document: {
  externalReference: string;
  lineDescriptions: string[];
}): { reference: StripeIds; lines: StripeIds } {
  return {
    reference: stripeIdsIn(document.externalReference),
    lines: stripeIdsIn(document.lineDescriptions.join('\n')),
  };
}
