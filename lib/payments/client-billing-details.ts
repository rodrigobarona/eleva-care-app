import { GENERIC_CONSUMER_NIF, normalizeTaxId } from '@/lib/invoicing/billing-profile';

/**
 * What a client typed at checkout that the expert needs to invoice them: the
 * tax number, the name given with the payment and the billing address. Stripe
 * holds it on the Checkout Session; the app keeps a copy per payment so the
 * expert can see it next to the session.
 */

export type ClientBillingDetails = {
  checkoutSessionId: string;
  /** The payment the checkout created. */
  paymentIntentId: string | null;
  /** What the client paid at this checkout, in cents. */
  amountTotal: number;
  /** ISO 4217, lower case as Stripe sends it. */
  currency: string;
  /** No spaces or punctuation, upper case; empty when the client left none. */
  taxId: string;
  /** The name given with the payment (it can differ from the client's). */
  billingName: string;
  addressLine1: string;
  addressLine2: string;
  postcode: string;
  city: string;
  region: string;
  /** ISO 3166-1 alpha-2, or empty. */
  country: string;
};

type Text = string | null | undefined;

/** The parts of a Stripe Checkout Session this reads (webhook payloads and API objects alike). */
export type CheckoutSessionBilling = {
  id: string;
  payment_status?: Text;
  amount_total?: number | null;
  currency?: Text;
  payment_intent?: string | { id: string } | null;
  custom_fields?: Array<{
    key: string;
    text?: { value?: Text } | null;
    numeric?: { value?: Text } | null;
  }> | null;
  customer_details?: {
    name?: Text;
    address?: {
      line1?: Text;
      line2?: Text;
      postal_code?: Text;
      city?: Text;
      state?: Text;
      country?: Text;
    } | null;
    tax_ids?: Array<{ value?: Text }> | null;
  } | null;
};

/** Key of the tax-number field on both checkouts (bookings and packs). */
export const CHECKOUT_TAX_ID_FIELD = 'nif';

const clean = (value: Text) => (typeof value === 'string' ? value.trim() : '');

/**
 * A tax number as stored. "PT123456789" (how Stripe wrote Portuguese numbers
 * when it collected them itself) becomes "123456789".
 */
export function normalizeClientTaxId(value: Text): string {
  const taxId = normalizeTaxId(clean(value));
  return /^PT\d{9}$/.test(taxId) ? taxId.slice(2) : taxId;
}

/** True for the number that stands for an unnamed private customer. */
export function isGenericConsumerTaxId(taxId: string): boolean {
  return taxId === GENERIC_CONSUMER_NIF;
}

/**
 * The client's billing details on a Checkout Session, or null when nothing
 * was charged at it: a Multibanco voucher not paid yet, or a session booked
 * with a pack code. Only a payment leads to an invoice, so only then is the
 * client's data kept.
 */
export function clientBillingDetailsFromCheckout(
  session: CheckoutSessionBilling,
): ClientBillingDetails | null {
  const amountTotal = session.amount_total ?? 0;
  if (!session.id || session.payment_status !== 'paid' || amountTotal <= 0) return null;

  const intent = session.payment_intent;
  const field = session.custom_fields?.find((item) => item.key === CHECKOUT_TAX_ID_FIELD);
  // Checkouts before April 2026 had no such field and collected the number
  // through Stripe's own tax ID field. Where the field exists, an empty one
  // means "no tax number": an older one must not be picked up in its place.
  const typed = field
    ? clean(field.text?.value) || clean(field.numeric?.value)
    : clean(session.customer_details?.tax_ids?.[0]?.value);
  const taxId = normalizeClientTaxId(typed);
  const address = session.customer_details?.address;

  return {
    checkoutSessionId: session.id,
    paymentIntentId: (typeof intent === 'string' ? intent : intent?.id) || null,
    amountTotal,
    currency: clean(session.currency).toLowerCase() || 'eur',
    // "Consumidor final" typed by hand is the same as leaving it empty.
    taxId: isGenericConsumerTaxId(taxId) ? '' : taxId,
    billingName: clean(session.customer_details?.name),
    addressLine1: clean(address?.line1),
    addressLine2: clean(address?.line2),
    postcode: clean(address?.postal_code),
    city: clean(address?.city),
    region: clean(address?.state),
    country: clean(address?.country).toUpperCase(),
  };
}

/** The details as the app keeps them, with what was refunded since. */
export type StoredClientBillingDetails = ClientBillingDetails & {
  /** Refunded so far, in cents; equal to `amountTotal` after a full refund. */
  amountRefunded: number;
};

/** What the "Invoice data" window shows for one payment, already in the reader's language. */
export type ClientInvoiceData = {
  kind: 'session' | 'pack';
  clientName: string;
  /** Null when the client left no tax number. */
  taxId: string | null;
  /** The name given with the payment, only when it isn't the client's name. */
  paymentName: string | null;
  /** One line, or null when no address was given. */
  address: string | null;
  serviceName: string;
  /** Day of the session, or of the pack purchase. */
  date: string;
  /** What the client paid at checkout. */
  amount: string;
  /** What was refunded since, or null when nothing was. */
  refunded: string | null;
};

/** Country names in a language ("PT" → "Portugal"); the code itself when unknown. */
export function countryNamer(intlLocale: string): (code: string) => string {
  const names = new Intl.DisplayNames([intlLocale], { type: 'region' });
  return (code) => {
    try {
      return names.of(code) ?? code;
    } catch {
      return code;
    }
  };
}

const sameName = (left: string, right: string) =>
  left.trim().toLocaleLowerCase() === right.trim().toLocaleLowerCase();

/** "Rua das Flores 10, 1000-001 Lisboa, Portugal", from whatever parts were given. */
export function addressLine(
  details: Pick<
    ClientBillingDetails,
    'addressLine1' | 'addressLine2' | 'postcode' | 'city' | 'region' | 'country'
  >,
  countryName: (code: string) => string,
): string | null {
  // A country alone is what Stripe records for most card payments: not an address.
  if (!details.addressLine1 && !details.postcode && !details.city) return null;
  const parts = [
    details.addressLine1,
    details.addressLine2,
    [details.postcode, details.city].filter(Boolean).join(' '),
    // Stripe fills the region with the city for some countries.
    details.region !== details.city ? details.region : '',
    details.country && countryName(details.country),
  ];
  return parts.filter(Boolean).join(', ');
}

/** Builds the window's content for one paid session or pack sale. */
export function toClientInvoiceData({
  kind,
  clientName,
  details,
  serviceName,
  date,
  money,
  countryName,
}: {
  kind: ClientInvoiceData['kind'];
  /** The name this booking or purchase was made under. */
  clientName: string;
  details: StoredClientBillingDetails;
  serviceName: string;
  date: string;
  /** Formats cents in a currency (upper-case ISO code). */
  money: (amount: number, currency: string) => string;
  countryName: (code: string) => string;
}): ClientInvoiceData {
  return {
    kind,
    clientName,
    taxId: details.taxId || null,
    paymentName:
      details.billingName && !sameName(details.billingName, clientName)
        ? details.billingName
        : null,
    address: addressLine(details, countryName),
    serviceName,
    date,
    // What Stripe charged, not the list price: a discount is already taken off.
    amount: money(details.amountTotal, details.currency.toUpperCase()),
    refunded:
      details.amountRefunded > 0
        ? money(details.amountRefunded, details.currency.toUpperCase())
        : null,
  };
}
