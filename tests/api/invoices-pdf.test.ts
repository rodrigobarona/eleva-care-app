import { GET } from '@/app/api/invoices/[id]/pdf/route';
import { isAdmin } from '@/lib/auth/roles.server';
import { ToconlineError } from '@/lib/integrations/toconline/config';
import { getDownloadableFeeInvoice } from '@/server/invoicing/invoices';
import { downloadFeeInvoicePdf } from '@/server/invoicing/pdf';
import { auth } from '@clerk/nextjs/server';

jest.mock('@/lib/auth/roles.server', () => ({ isAdmin: jest.fn() }));
jest.mock('@/server/invoicing/invoices', () => ({ getDownloadableFeeInvoice: jest.fn() }));
jest.mock('@/server/invoicing/pdf', () => ({ downloadFeeInvoicePdf: jest.fn() }));

const authMock = auth as unknown as jest.Mock;
const isAdminMock = isAdmin as jest.MockedFunction<typeof isAdmin>;
const getInvoice = getDownloadableFeeInvoice as jest.MockedFunction<
  typeof getDownloadableFeeInvoice
>;
const download = downloadFeeInvoicePdf as jest.MockedFunction<typeof downloadFeeInvoicePdf>;

const INVOICE_ID = '4f3c2b1a-0d9e-4f8a-9b7c-6d5e4f3a2b1c';
const invoice = {
  id: INVOICE_ID,
  expertClerkUserId: 'user_owner',
  status: 'issued' as const,
  toconlineDocumentId: '299',
  toconlineDocumentNo: 'FT ELEVA/90',
  toconlineReceiptId: '200',
  toconlineReceiptNo: 'RC ELEVA/90',
};
const file = new ArrayBuffer(8);

/** The test setup's Response keeps the constructor arguments. */
type TestResponse = { status: number; body: unknown; init?: { headers?: Record<string, string> } };

async function request(id = INVOICE_ID, query = '') {
  const response = await GET(new Request(`https://eleva.care/api/invoices/${id}/pdf${query}`), {
    params: Promise.resolve({ id }),
  });
  return response as unknown as TestResponse;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  authMock.mockResolvedValue({ userId: 'user_owner' });
  isAdminMock.mockResolvedValue(false);
  getInvoice.mockResolvedValue(invoice);
  download.mockResolvedValue({ file, fileName: 'FT-ELEVA-90.pdf' });
});

describe('GET /api/invoices/[id]/pdf', () => {
  it('refuses signed-out visitors before looking anything up', async () => {
    authMock.mockResolvedValue({ userId: null });
    const response = await request();
    expect(response.status).toBe(401);
    expect(getInvoice).not.toHaveBeenCalled();
  });

  it('gives the expert their own invoice as a private PDF download', async () => {
    const response = await request();
    expect(response.status).toBe(200);
    expect(response.body).toBe(file);
    expect(response.init?.headers).toEqual({
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'attachment; filename="FT-ELEVA-90.pdf"',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    expect(download).toHaveBeenCalledWith(invoice, 'invoice');
  });

  it('downloads the receipt when asked', async () => {
    await request(INVOICE_ID, '?kind=receipt');
    expect(download).toHaveBeenCalledWith(invoice, 'receipt');
  });

  it("answers 404 for another expert's invoice, without fetching the file", async () => {
    authMock.mockResolvedValue({ userId: 'user_other' });
    const response = await request();
    expect(response.status).toBe(404);
    expect(download).not.toHaveBeenCalled();
  });

  it('lets an admin download any invoice', async () => {
    authMock.mockResolvedValue({ userId: 'user_admin' });
    isAdminMock.mockResolvedValue(true);
    expect((await request()).status).toBe(200);
  });

  it('answers 404 for an unknown or malformed id, and for a missing receipt', async () => {
    getInvoice.mockResolvedValue(null);
    expect((await request()).status).toBe(404);

    getInvoice.mockClear();
    expect((await request("1' OR '1'='1")).status).toBe(404);
    expect(getInvoice).not.toHaveBeenCalled();

    getInvoice.mockResolvedValue(invoice);
    download.mockResolvedValue(null);
    expect((await request(INVOICE_ID, '?kind=receipt')).status).toBe(404);
  });

  it('answers 502 when TOConline fails and 503 when it is busy', async () => {
    download.mockRejectedValue(new ToconlineError('provider', 'TOConline answered 500', 500));
    const failed = await request();
    expect(failed.status).toBe(502);
    expect(failed.body).toEqual({ error: 'unavailable' });

    download.mockRejectedValue(new ToconlineError('rate_limited', 'slow down', 429));
    const busy = await request();
    expect(busy.status).toBe(503);
    expect(busy.body).toEqual({ error: 'busy' });
  });
});
