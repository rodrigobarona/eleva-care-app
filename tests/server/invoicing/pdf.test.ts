import { fetchToconlinePdf } from '@/lib/integrations/toconline/client';
import { getPrintUrl } from '@/lib/integrations/toconline/read';
import { downloadFeeInvoicePdf, pdfFileName } from '@/server/invoicing/pdf';

jest.mock('@/lib/integrations/toconline/client', () => ({ fetchToconlinePdf: jest.fn() }));
jest.mock('@/lib/integrations/toconline/read', () => ({ getPrintUrl: jest.fn() }));

const printUrl = getPrintUrl as jest.MockedFunction<typeof getPrintUrl>;
const fetchPdf = fetchToconlinePdf as jest.MockedFunction<typeof fetchToconlinePdf>;

const invoice = {
  id: 'a',
  expertClerkUserId: 'user_owner',
  status: 'issued' as const,
  toconlineDocumentId: '299',
  toconlineDocumentNo: 'FT ELEVA/90',
  toconlineReceiptId: '200' as string | null,
  toconlineReceiptNo: 'RC ELEVA/90' as string | null,
};
const file = new ArrayBuffer(4);

beforeEach(() => {
  jest.clearAllMocks();
  printUrl.mockResolvedValue('https://app33.toconline.pt/public-file/x');
  fetchPdf.mockResolvedValue(file);
});

describe('fee invoice PDFs', () => {
  it('names files after the document, safely', () => {
    expect(pdfFileName('FT ELEVA/90', 'fatura')).toBe('FT-ELEVA-90.pdf');
    expect(pdfFileName(' "../etc/passwd"\r\n', 'fatura')).toBe('etc-passwd.pdf');
    expect(pdfFileName('', 'recibo')).toBe('recibo.pdf');
  });

  it('fetches the invoice by its TOConline document id', async () => {
    await expect(downloadFeeInvoicePdf(invoice, 'invoice')).resolves.toEqual({
      file,
      fileName: 'FT-ELEVA-90.pdf',
    });
    expect(printUrl).toHaveBeenCalledWith('299', 'Document');
    expect(fetchPdf).toHaveBeenCalledWith('https://app33.toconline.pt/public-file/x');
  });

  it('fetches the receipt by its own id, or nothing when there is none', async () => {
    await expect(downloadFeeInvoicePdf(invoice, 'receipt')).resolves.toEqual({
      file,
      fileName: 'RC-ELEVA-90.pdf',
    });
    expect(printUrl).toHaveBeenCalledWith('200', 'Receipt');

    printUrl.mockClear();
    await expect(
      downloadFeeInvoicePdf({ ...invoice, toconlineReceiptId: null }, 'receipt'),
    ).resolves.toBeNull();
    expect(printUrl).not.toHaveBeenCalled();
  });
});
