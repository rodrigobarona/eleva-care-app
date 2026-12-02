import { toconlineGet } from '@/lib/integrations/toconline/client';
import { ToconlineError } from '@/lib/integrations/toconline/config';
import {
  eurosToCents,
  getCustomer,
  getPrintUrl,
  listDocumentSeries,
  listReceipts,
  listSalesDocuments,
  listServices,
  listTaxes,
} from '@/lib/integrations/toconline/read';

jest.mock('@/lib/integrations/toconline/client', () => ({ toconlineGet: jest.fn() }));

const get = toconlineGet as jest.MockedFunction<typeof toconlineGet>;

/** A sales document as TOConline returns it (only the fields the app reads). */
function document(id: number, attributes: Record<string, unknown> = {}, lineId = id + 1000) {
  return {
    type: 'commercial_sales_documents',
    id: `${id}`,
    attributes: {
      document_no: `FT ELEVA/${id}`,
      document_type: 'FT',
      document_series_prefix: 'ELEVA',
      status: 3,
      date: '2026-10-13',
      gross_total: 12,
      net_total: 9.76,
      tax_payable: 2.24,
      currency_iso_code: 'EUR',
      receipts_ids: [200],
      communication_status: 'success',
      external_reference: 'py_3T7Babcdefgh',
      ...attributes,
    },
    relationships: {
      customer: { data: { type: 'customers', id: '17' } },
      lines: { data: [{ type: 'commercial_sales_document_lines', id: `${lineId}` }] },
    },
  };
}

const line = (id: number, description: string) => ({
  type: 'commercial_sales_document_lines',
  id: `${id}`,
  attributes: { description, quantity: 1, unit_price: 12 },
});

beforeEach(() => get.mockReset());

describe('reading TOConline', () => {
  it('converts euros to cents without float drift', () => {
    expect(eurosToCents(10.5)).toBe(1050);
    expect(eurosToCents(8.54)).toBe(854);
    expect(eurosToCents('1.15')).toBe(115);
    expect(eurosToCents(0)).toBe(0);
    expect(eurosToCents(null)).toBeNull();
    expect(eurosToCents('abc')).toBeNull();
  });

  it('lists the series of a prefix', async () => {
    get.mockResolvedValueOnce({
      data: [
        {
          id: '299',
          type: 'commercial_document_series',
          attributes: {
            document_type: 'FT',
            prefix: 'ELEVA',
            number: 90,
            at_status: 'active',
            active: true,
          },
        },
        {
          id: '283',
          type: 'commercial_document_series',
          attributes: {
            document_type: 'SI',
            prefix: 'ELEVA',
            number: 0,
            at_status: 'uncommunicated',
          },
        },
      ],
    });

    expect(await listDocumentSeries('ELEVA')).toEqual([
      {
        id: '299',
        documentType: 'FT',
        prefix: 'ELEVA',
        lastNumber: 90,
        atStatus: 'active',
        active: true,
      },
      {
        id: '283',
        documentType: 'SI',
        prefix: 'ELEVA',
        lastNumber: 0,
        atStatus: 'uncommunicated',
        active: false,
      },
    ]);
    expect(get).toHaveBeenCalledWith('/api/commercial_document_series?filter%5Bprefix%5D=ELEVA');
  });

  it('tells current tax rates from expired ones', async () => {
    get.mockResolvedValueOnce({
      data: [
        {
          id: '1',
          attributes: {
            tax_code: 'NOR',
            tax_country_region: 'PT',
            tax_percentage: '23',
            tax_expiration_date: null,
          },
        },
        {
          id: '21',
          attributes: {
            tax_code: 'NOR',
            tax_country_region: 'PT',
            tax_percentage: '21',
            tax_expiration_date: '2010-12-31',
          },
        },
      ],
    });
    expect(await listTaxes({ code: 'NOR', region: 'PT' })).toEqual([
      { id: '1', code: 'NOR', region: 'PT', percentage: 23, expired: false },
      { id: '21', code: 'NOR', region: 'PT', percentage: 21, expired: true },
    ]);
  });

  it('lists service items', async () => {
    get.mockResolvedValueOnce({
      data: [
        { id: '5', attributes: { item_code: 'ELEVA', is_active: true } },
        { id: '6', attributes: { item_code: 'OLD', is_active: false } },
      ],
    });
    expect(await listServices()).toEqual([
      { id: '5', code: 'ELEVA', active: true },
      { id: '6', code: 'OLD', active: false },
    ]);
  });

  it('reads a customer with the main address and the invoice mailbox', async () => {
    get.mockResolvedValueOnce({
      data: {
        id: '17',
        type: 'customers',
        attributes: {
          tax_registration_number: '123456789',
          business_name: 'Ana Silva',
          country_iso_alpha_2: 'pt',
          email: null,
        },
        relationships: {
          main_address: { data: { type: 'addresses', id: '120' } },
          main_email_address: { data: { type: 'email_addresses', id: '62' } },
        },
      },
      included: [
        { type: 'addresses', id: '999', attributes: { address_detail: 'Other street' } },
        {
          type: 'addresses',
          id: '120',
          attributes: { address_detail: 'Rua A 1', postcode: '1000-001', city: 'Lisboa' },
        },
        { type: 'email_addresses', id: '62', attributes: { email: 'Ana@Example.com' } },
      ],
    });

    expect(await getCustomer('17')).toEqual({
      id: '17',
      taxId: '123456789',
      businessName: 'Ana Silva',
      country: 'PT',
      email: 'ana@example.com',
      addressLine: 'Rua A 1',
      postcode: '1000-001',
      city: 'Lisboa',
    });
    expect(get).toHaveBeenCalledWith('/api/customers/17?include=main_address,main_email_address');
  });

  it('falls back to the plain email, and to empty address fields', async () => {
    get.mockResolvedValueOnce({
      data: {
        id: '21',
        attributes: {
          tax_registration_number: '999999990',
          business_name: 'B',
          email: 'b@example.com',
        },
      },
    });
    expect(await getCustomer('21')).toMatchObject({
      email: 'b@example.com',
      addressLine: '',
      postcode: '',
      city: '',
      country: '',
    });
  });

  it('reads sales documents with their lines, in cents', async () => {
    get
      .mockResolvedValueOnce({
        data: [document(299), document(182, { external_reference: '', receipts_ids: null }, 184)],
        included: [line(184, 'Taxa\n#pi_3SoQabcdefgh'), line(1299, 'Taxa de serviço')],
      })
      .mockResolvedValueOnce({ data: [] });

    const documents = await listSalesDocuments('ELEVA');
    expect(documents).toHaveLength(2);
    expect(documents[0]).toEqual({
      id: '299',
      documentNo: 'FT ELEVA/299',
      documentType: 'FT',
      seriesPrefix: 'ELEVA',
      status: 3,
      date: '2026-10-13',
      grossCents: 1200,
      netCents: 976,
      vatCents: 224,
      currency: 'eur',
      receiptIds: ['200'],
      communicationStatus: 'success',
      externalReference: 'py_3T7Babcdefgh',
      customerId: '17',
      lineDescriptions: ['Taxa de serviço'],
    });
    expect(documents[1].receiptIds).toEqual([]);
    expect(documents[1].lineDescriptions).toEqual(['Taxa\n#pi_3SoQabcdefgh']);
    expect(get.mock.calls[0][0]).toBe(
      '/api/commercial_sales_documents?filter%5Bdocument_series_prefix%5D=ELEVA&include=lines&page%5Bsize%5D=100&page%5Bnumber%5D=1',
    );
  });

  it('keeps asking for pages until one brings nothing new, and drops other series', async () => {
    const fullPage = Array.from({ length: 100 }, (_, index) => document(index + 1));
    get
      .mockResolvedValueOnce({ data: fullPage })
      .mockResolvedValueOnce({
        data: [document(101), document(500, { document_series_prefix: '2026' })],
      })
      .mockResolvedValueOnce({ data: [] });

    const documents = await listSalesDocuments('ELEVA');
    expect(documents).toHaveLength(101);
    expect(get).toHaveBeenCalledTimes(3);
    expect(get.mock.calls[1][0]).toContain('page%5Bnumber%5D=2');
  });

  it('misses nothing when TOConline sends smaller pages than asked for', async () => {
    const page = (from: number) => Array.from({ length: 50 }, (_, index) => document(from + index));
    get
      .mockResolvedValueOnce({ data: page(1) })
      .mockResolvedValueOnce({ data: page(51) })
      .mockResolvedValueOnce({ data: [document(101)] })
      .mockResolvedValueOnce({ data: [] });

    expect(await listSalesDocuments('ELEVA')).toHaveLength(101);
  });

  it('stops, without duplicates, if TOConline repeats the same page', async () => {
    get.mockResolvedValue({ data: [document(1), document(2)] });

    expect(await listSalesDocuments('ELEVA')).toHaveLength(2);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('lists the receipts of a series, a page at a time', async () => {
    get
      .mockResolvedValueOnce([
        { id: 200, document_no: 'RC ELEVA/90', document_series_id: 303 },
        { id: 2, document_no: 'RC FRE/1', document_series_id: 64 },
      ])
      .mockResolvedValueOnce([]);
    expect(await listReceipts('303')).toEqual([{ id: '200', documentNo: 'RC ELEVA/90' }]);
    expect(get).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenCalledWith(
      '/api/v1/commercial_sales_receipts?filter%5Bdocument_series_id%5D=303&page%5Bsize%5D=200&page%5Bnumber%5D=1',
      { format: 'json' },
    );
  });

  it('builds the print link from its parts', async () => {
    const printAnswer = (url: unknown) => ({ data: { type: 'x', id: '299', attributes: { url } } });
    get.mockResolvedValueOnce(
      printAnswer({
        scheme: 'https',
        host: 'app33.toconline.pt',
        port: 443,
        path: '/public-file/abc.pdf',
      }),
    );
    expect(await getPrintUrl('299', 'Document')).toBe(
      'https://app33.toconline.pt/public-file/abc.pdf',
    );
    expect(get).toHaveBeenCalledWith(
      '/api/url_for_print/299?filter%5Btype%5D=Document&filter%5Bcopies%5D=1',
    );

    get.mockResolvedValueOnce(
      printAnswer({ scheme: 'https', host: 'app33.toconline.pt', port: 8443, path: '/f' }),
    );
    expect(await getPrintUrl('200', 'Receipt')).toBe('https://app33.toconline.pt:8443/f');
  });

  it('refuses answers it does not understand', async () => {
    get.mockResolvedValueOnce({ data: { id: '1', attributes: { url: { scheme: 'https' } } } });
    await expect(getPrintUrl('1', 'Document')).rejects.toBeInstanceOf(ToconlineError);

    get.mockResolvedValueOnce('<html>');
    await expect(listDocumentSeries('ELEVA')).rejects.toBeInstanceOf(ToconlineError);

    get.mockResolvedValueOnce({ data: [] });
    await expect(listReceipts('303')).rejects.toBeInstanceOf(ToconlineError);
  });

  it('does not take an answer without data for the end of a list', async () => {
    const fullPage = Array.from({ length: 100 }, (_, index) => document(index + 1));
    get.mockResolvedValueOnce({ data: fullPage }).mockResolvedValueOnce({});

    await expect(listSalesDocuments('ELEVA')).rejects.toBeInstanceOf(ToconlineError);
  });
});
