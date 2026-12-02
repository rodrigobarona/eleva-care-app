import { toconlineGet } from './client';
import { ToconlineError } from './config';

/**
 * What the app reads from TOConline: series, taxes, the service item,
 * customers, sales documents (invoices), receipts and print links. Shapes
 * were checked against the live account on 2026-12-02; fields the app
 * doesn't use are left out.
 */

type Resource = {
  id: string;
  type: string;
  attributes: Record<string, unknown>;
  relationships: Record<string, unknown>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toResource(value: unknown): Resource | null {
  if (!isRecord(value)) return null;
  const id =
    typeof value.id === 'string' ? value.id : typeof value.id === 'number' ? `${value.id}` : '';
  if (!id) return null;
  return {
    id,
    type: typeof value.type === 'string' ? value.type : '',
    attributes: isRecord(value.attributes) ? value.attributes : {},
    relationships: isRecord(value.relationships) ? value.relationships : {},
  };
}

function resourceList(value: unknown): Resource[] {
  const list = Array.isArray(value) ? value : value == null ? [] : [value];
  return list.map(toResource).filter((item): item is Resource => item !== null);
}

/**
 * The `data` of a JSON:API answer, always as a list. An answer without a
 * `data` member is refused: read as "nothing more", it would end a list early.
 */
function dataOf(body: unknown): Resource[] {
  if (!isRecord(body) || !('data' in body)) {
    throw new ToconlineError('invalid_response', 'Unexpected TOConline answer');
  }
  return resourceList(body.data);
}

function includedOf(body: unknown): Resource[] {
  return isRecord(body) ? resourceList(body.included) : [];
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' ? `${value}` : '';
}

function numberOrNull(value: unknown): number | null {
  const parsed =
    typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? +value : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

/** Euros as TOConline sends them (10.5) to cents (1050). */
export function eurosToCents(value: unknown): number | null {
  const amount = numberOrNull(value);
  return amount === null ? null : Math.round(amount * 100);
}

/** Id of a to-one relationship (`relationships.customer.data.id`). */
function relatedId(resource: Resource, name: string): string | null {
  const relationship = resource.relationships[name];
  if (!isRecord(relationship) || !isRecord(relationship.data)) return null;
  return text(relationship.data.id) || null;
}

/** Ids of a to-many relationship (`relationships.lines.data[].id`). */
function relatedIds(resource: Resource, name: string): string[] {
  const relationship = resource.relationships[name];
  if (!isRecord(relationship) || !Array.isArray(relationship.data)) return [];
  return relationship.data.flatMap((item) =>
    isRecord(item) && text(item.id) ? [text(item.id)] : [],
  );
}

function query(filters: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '') params.set(key, `${value}`);
  }
  return params.toString();
}

// ---------------------------------------------------------------------------
// Series, taxes, service item
// ---------------------------------------------------------------------------

export type ToconlineSeries = {
  id: string;
  /** FT (invoice), RC (receipt), NC (credit note)… */
  documentType: string;
  prefix: string;
  /** Number of the last document issued in the series. */
  lastNumber: number;
  /** `active` once the series is registered with the tax authority. */
  atStatus: string;
  active: boolean;
};

export async function listDocumentSeries(prefix: string): Promise<ToconlineSeries[]> {
  const body = await toconlineGet(
    `/api/commercial_document_series?${query({ 'filter[prefix]': prefix })}`,
  );
  return dataOf(body).map((series) => ({
    id: series.id,
    documentType: text(series.attributes.document_type),
    prefix: text(series.attributes.prefix),
    lastNumber: numberOrNull(series.attributes.number) ?? 0,
    atStatus: text(series.attributes.at_status),
    active: series.attributes.active === true,
  }));
}

export type ToconlineTax = {
  id: string;
  code: string;
  region: string;
  percentage: number | null;
  /** Old rates stay listed with the day they stopped applying. */
  expired: boolean;
};

export async function listTaxes(filter: { code: string; region: string }): Promise<ToconlineTax[]> {
  const body = await toconlineGet(
    `/api/taxes?${query({ 'filter[tax_code]': filter.code, 'filter[tax_country_region]': filter.region })}`,
  );
  return dataOf(body).map((tax) => ({
    id: tax.id,
    code: text(tax.attributes.tax_code),
    region: text(tax.attributes.tax_country_region),
    percentage: numberOrNull(tax.attributes.tax_percentage),
    expired: Boolean(text(tax.attributes.tax_expiration_date)),
  }));
}

export type ToconlineService = { id: string; code: string; active: boolean };

export async function listServices(): Promise<ToconlineService[]> {
  const body = await toconlineGet('/api/services');
  return dataOf(body).map((service) => ({
    id: service.id,
    code: text(service.attributes.item_code),
    active: service.attributes.is_active !== false,
  }));
}

// ---------------------------------------------------------------------------
// Customers (the experts Eleva invoices)
// ---------------------------------------------------------------------------

export type ToconlineCustomer = {
  id: string;
  taxId: string;
  businessName: string;
  /** ISO 3166-1 alpha-2. */
  country: string;
  /** Invoice mailbox: the related main email address, else the plain attribute. */
  email: string;
  addressLine: string;
  postcode: string;
  city: string;
};

export async function getCustomer(id: string): Promise<ToconlineCustomer | null> {
  const body = await toconlineGet(
    `/api/customers/${encodeURIComponent(id)}?include=main_address,main_email_address`,
  );
  const [customer] = dataOf(body);
  if (!customer) return null;

  const included = includedOf(body);
  const find = (type: string, relatedTo: string) => {
    const wanted = relatedId(customer, relatedTo);
    return included.find((item) => item.type === type && item.id === wanted);
  };
  const address = find('addresses', 'main_address');
  const email = find('email_addresses', 'main_email_address');

  return {
    id: customer.id,
    taxId: text(customer.attributes.tax_registration_number),
    businessName: text(customer.attributes.business_name),
    country: text(customer.attributes.country_iso_alpha_2).toUpperCase(),
    email: (text(email?.attributes.email) || text(customer.attributes.email)).toLowerCase(),
    addressLine: text(address?.attributes.address_detail),
    postcode: text(address?.attributes.postcode),
    city: text(address?.attributes.city),
  };
}

// ---------------------------------------------------------------------------
// Sales documents (invoices) and receipts
// ---------------------------------------------------------------------------

/** TOConline document status: 0 draft, 1 finalized, 3 finalized and settled, 4 voided. */
export const TOCONLINE_STATUS_VOIDED = 4;
export const TOCONLINE_ISSUED_STATUSES: readonly number[] = [1, 3];

export type ToconlineSalesDocument = {
  id: string;
  /** e.g. "FT ELEVA/90"; empty for a draft. */
  documentNo: string;
  documentType: string;
  seriesPrefix: string;
  status: number | null;
  /** Invoice date, YYYY-MM-DD. */
  date: string;
  grossCents: number | null;
  netCents: number | null;
  vatCents: number | null;
  currency: string;
  receiptIds: string[];
  /** `success` once the tax authority has it. */
  communicationStatus: string;
  /** The Stripe charge id the invoice was issued for, when it carries one. */
  externalReference: string;
  customerId: string | null;
  /** Text of each line; the first invoices name the Stripe payment here. */
  lineDescriptions: string[];
};

function toSalesDocument(document: Resource, lines: Resource[] = []): ToconlineSalesDocument {
  const { attributes } = document;
  const receipts = Array.isArray(attributes.receipts_ids) ? attributes.receipts_ids : [];
  return {
    id: document.id,
    documentNo: text(attributes.document_no),
    documentType: text(attributes.document_type),
    seriesPrefix: text(attributes.document_series_prefix),
    status: numberOrNull(attributes.status),
    date: text(attributes.date).slice(0, 10),
    grossCents: eurosToCents(attributes.gross_total),
    netCents: eurosToCents(attributes.net_total),
    vatCents: eurosToCents(attributes.tax_payable),
    currency: text(attributes.currency_iso_code).toLowerCase() || 'eur',
    receiptIds: receipts.map(text).filter(Boolean),
    communicationStatus: text(attributes.communication_status),
    externalReference: text(attributes.external_reference),
    customerId: relatedId(document, 'customer'),
    lineDescriptions: lines.map((line) => text(line.attributes.description)).filter(Boolean),
  };
}

const PAGE_SIZE = 100;
const MAX_PAGES = 100;

/**
 * Reads every page of a list. It stops at the first page that brings nothing
 * new, not at the first short one: that also holds if TOConline caps the page
 * size, or ignores the page number and repeats itself.
 */
async function everyPage<Item>(
  fetchPage: (page: number) => Promise<Item[]>,
  idOf: (item: Item) => string,
): Promise<Item[]> {
  const seen = new Map<string, Item>();
  for (let page = 1; page <= MAX_PAGES; page++) {
    const sizeBefore = seen.size;
    for (const item of await fetchPage(page)) {
      const id = idOf(item);
      if (!seen.has(id)) seen.set(id, item);
    }
    if (seen.size === sizeBefore) return [...seen.values()];
  }
  throw new ToconlineError('invalid_response', 'TOConline returned too many pages');
}

/** Every sales document of a series, with its lines, oldest first. */
export async function listSalesDocuments(seriesPrefix: string): Promise<ToconlineSalesDocument[]> {
  const documents = await everyPage(
    async (page) => {
      const body = await toconlineGet(
        `/api/commercial_sales_documents?${query({
          'filter[document_series_prefix]': seriesPrefix,
          include: 'lines',
          'page[size]': PAGE_SIZE,
          'page[number]': page,
        })}`,
      );
      const lines = new Map(
        includedOf(body)
          .filter((item) => item.type === 'commercial_sales_document_lines')
          .map((line) => [line.id, line]),
      );
      return dataOf(body).map((document) =>
        toSalesDocument(
          document,
          relatedIds(document, 'lines').flatMap((id) => lines.get(id) ?? []),
        ),
      );
    },
    (document) => document.id,
  );
  // The filter is trusted but checked: a wrong match must never be imported.
  return documents.filter((document) => document.seriesPrefix === seriesPrefix);
}

export type ToconlineReceipt = { id: string; documentNo: string };

/**
 * Every receipt of a receipt series, in as few calls as possible: TOConline
 * pauses the `/api/v1` endpoints for about 20 seconds after 20 quick requests.
 */
export async function listReceipts(seriesId: string): Promise<ToconlineReceipt[]> {
  return everyPage(
    async (page) => {
      const body = await toconlineGet(
        `/api/v1/commercial_sales_receipts?${query({
          'filter[document_series_id]': seriesId,
          'page[size]': 200,
          'page[number]': page,
        })}`,
        { format: 'json' },
      );
      if (!Array.isArray(body)) {
        throw new ToconlineError('invalid_response', 'Unexpected TOConline answer for receipts');
      }
      return body.flatMap((item) =>
        isRecord(item) && text(item.id) && text(item.document_series_id) === seriesId
          ? [{ id: text(item.id), documentNo: text(item.document_no) }]
          : [],
      );
    },
    (receipt) => receipt.id,
  );
}

/**
 * The link to a finalized document's PDF. TOConline answers with the parts
 * of the address; the link works without signing in, so it is fetched on the
 * server and never shown to anyone.
 */
export async function getPrintUrl(id: string, type: 'Document' | 'Receipt'): Promise<string> {
  const body = await toconlineGet(
    `/api/url_for_print/${encodeURIComponent(id)}?${query({ 'filter[type]': type, 'filter[copies]': 1 })}`,
  );
  const [print] = dataOf(body);
  const url = print?.attributes.url;
  if (!isRecord(url)) {
    throw new ToconlineError('invalid_response', 'TOConline gave no print link');
  }
  const scheme = text(url.scheme);
  const host = text(url.host);
  const path = text(url.path);
  if (!scheme || !host || !path.startsWith('/')) {
    throw new ToconlineError('invalid_response', 'TOConline gave an incomplete print link');
  }
  const port = numberOrNull(url.port);
  const defaultPort = scheme === 'https' ? 443 : 80;
  return `${scheme}://${host}${port && port !== defaultPort ? `:${port}` : ''}${path}`;
}
