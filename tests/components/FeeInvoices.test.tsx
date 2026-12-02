import { InvoiceDetailsSection } from '@/app/(private)/account/billing/invoice-details-section';
import { createEarningsFormatter } from '@/components/features/earnings/earnings-format';
import {
  EarningsInvoices,
  RecordInvoiceLink,
} from '@/components/features/earnings/EarningsInvoices';
import type { EarningsTranslator } from '@/components/features/earnings/EarningsSections';
import { InvoiceDownloadButton } from '@/components/features/invoicing/InvoiceDownloadButton';
import { saveOwnBillingProfile } from '@/server/actions/invoicing';
import type { FeeInvoice } from '@/server/invoicing/invoices';
import { configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getTranslations } from 'next-intl/server';
import React from 'react';
import { toast } from 'sonner';

// The form validates on submit and renders a Radix Select: slow on a busy
// machine, so waits get more room than the one-second default.
jest.setTimeout(30_000);
configure({ asyncUtilTimeout: 10_000 });

// Radix Select measures itself; jsdom has no ResizeObserver.
global.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

jest.mock('@/server/actions/invoicing', () => ({ saveOwnBillingProfile: jest.fn() }));
jest.mock('sonner', () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}));

const save = saveOwnBillingProfile as jest.MockedFunction<typeof saveOwnBillingProfile>;
const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;

const details = {
  legalName: 'Ana Silva',
  taxId: '123456789',
  addressLine: 'Rua das Flores 10',
  postcode: '1000-001',
  city: 'Lisboa',
  country: 'PT',
  invoiceEmail: 'ana@example.com',
};
const defaults = { country: 'PT', invoiceEmail: 'ana@example.com' };

function type(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

beforeEach(() => jest.clearAllMocks());

describe('InvoiceDetailsSection', () => {
  it('starts empty, with the account email and country filled in', () => {
    render(<InvoiceDetailsSection details={null} defaults={defaults} />);

    expect(screen.getByText('Not filled in')).toBeTruthy();
    expect((screen.getByLabelText('Email for invoices') as HTMLInputElement).value).toBe(
      'ana@example.com',
    );
    expect((screen.getByLabelText('Name or company') as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('button', { name: 'Save details' })).toHaveProperty('disabled', false);
  });

  it('explains what is wrong and saves nothing', async () => {
    render(<InvoiceDetailsSection details={null} defaults={defaults} />);
    type('Name or company', 'Ana Silva');
    type('Tax number (NIF)', '123456780');
    type('Address', 'Rua das Flores 10');
    type('Postcode', '1000');
    fireEvent.click(screen.getByRole('button', { name: 'Save details' }));

    expect(await screen.findByText('Enter a valid NIF: 9 digits.')).toBeTruthy();
    expect(screen.getByText('Use the format 1234-567.')).toBeTruthy();
    expect(screen.getByText('Fill in this field.')).toBeTruthy(); // city
    expect(save).not.toHaveBeenCalled();
  });

  it('saves valid details and shows they are waiting to be checked', async () => {
    save.mockResolvedValue({ ok: true, status: 'pending' });
    render(<InvoiceDetailsSection details={null} defaults={defaults} />);
    type('Name or company', 'Ana Silva');
    type('Tax number (NIF)', '123 456 789');
    type('Address', 'Rua das Flores 10');
    type('Postcode', '1000-001');
    type('City', 'Lisboa');
    fireEvent.click(screen.getByRole('button', { name: 'Save details' }));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledWith({ ...details, taxId: '123456789' });
    expect(await screen.findByText('Waiting for Eleva to check')).toBeTruthy();
    expect(toast.success).toHaveBeenCalledWith(
      'Details saved. Eleva checks them before your next invoice.',
    );
  });

  it('shows checked details and only saves after a change', async () => {
    save.mockResolvedValue({ ok: false, error: 'failed' });
    render(
      <InvoiceDetailsSection details={{ ...details, status: 'confirmed' }} defaults={defaults} />,
    );

    expect(screen.getByText('Checked by Eleva')).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Save details' });
    expect(button).toHaveProperty('disabled', true);

    type('City', 'Porto');
    expect(button).toHaveProperty('disabled', false);
    fireEvent.click(button);

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("The details couldn't be saved. Try again."),
    );
    // A failed save doesn't pretend anything changed.
    expect(screen.getByText('Checked by Eleva')).toBeTruthy();
  });

  it('reports a save request that never reached the server, and locks the form meanwhile', async () => {
    let fail: (reason: Error) => void = () => {};
    save.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));
    render(
      <InvoiceDetailsSection details={{ ...details, status: 'confirmed' }} defaults={defaults} />,
    );
    type('City', 'Porto');
    fireEvent.click(screen.getByRole('button', { name: 'Save details' }));

    await waitFor(() => expect(save).toHaveBeenCalled());
    // An edit made while saving would be lost when the form resets.
    await waitFor(() =>
      expect(
        (screen.getByLabelText('City') as HTMLInputElement).closest('fieldset')?.disabled,
      ).toBe(true),
    );

    fail(new Error('Failed to fetch'));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("The details couldn't be saved. Try again."),
    );
    expect((screen.getByLabelText('City') as HTMLInputElement).value).toBe('Porto');
    expect(screen.getByText('Checked by Eleva')).toBeTruthy();
  });

  it('shows an error instead of an empty form when the details could not be loaded', () => {
    render(<InvoiceDetailsSection details="unavailable" defaults={defaults} />);

    expect(
      screen.getByText("Your invoice details couldn't be loaded. Reload the page to try again."),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save details' })).toBeNull();
    expect(screen.queryByText('Not filled in')).toBeNull();
  });

  it('asks for a country again when the stored one is not offered', async () => {
    render(
      <InvoiceDetailsSection
        details={{ ...details, country: 'AO', status: 'pending' }}
        defaults={defaults}
      />,
    );
    type('City', 'Luanda');
    fireEvent.click(screen.getByRole('button', { name: 'Save details' }));

    await waitFor(() => expect(screen.getAllByText('Fill in this field.').length).toBe(1));
    expect(save).not.toHaveBeenCalled();
  });
});

describe('EarningsInvoices', () => {
  const fmt = createEarningsFormatter({ locale: 'en', timeZone: 'Europe/Lisbon', currency: 'EUR' });
  const invoices: FeeInvoice[] = [
    {
      id: 'invoice-90',
      number: 'FT ELEVA/90',
      invoiceDate: '2026-10-13',
      currency: 'eur',
      grossAmount: 1200,
      netAmount: 976,
      vatAmount: 224,
      status: 'issued',
      receiptNumber: 'RC ELEVA/90',
      reportedToTaxAuthority: true,
      subject: {
        kind: 'session',
        clientName: 'Marta P.',
        serviceName: 'Pelvic health consult',
        sessionStartTime: new Date('2026-10-13T09:30:00Z'),
      },
    },
    {
      id: 'invoice-19',
      number: 'FT ELEVA/19',
      invoiceDate: '2026-03-09',
      currency: 'eur',
      grossAmount: 4875,
      netAmount: 3963,
      vatAmount: 912,
      status: 'issued',
      receiptNumber: null,
      reportedToTaxAuthority: true,
      subject: {
        kind: 'pack',
        clientName: 'Rita S.',
        packName: '5 sessions',
        purchasedAt: new Date('2026-03-04T09:08:00Z'),
      },
    },
  ];

  async function renderInvoices(list: FeeInvoice[] | null) {
    const t = (await getTranslations({
      locale: 'en',
      namespace: 'earnings',
    })) as unknown as EarningsTranslator;
    render(
      await EarningsInvoices({ invoices: Promise.resolve(list), periodLabel: '2026', t, fmt }),
    );
  }

  it('lists invoices with amounts, what they are for, and their receipts', async () => {
    await renderInvoices(invoices);

    expect(screen.getByText('2 invoices · €60.75 with VAT')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download invoice FT ELEVA/90 (PDF)' })).toBeTruthy();
    expect(screen.getByText('Marta P. · Pelvic health consult')).toBeTruthy();
    expect(screen.getByText(fmt.calendarDay('2026-10-13'))).toBeTruthy();
    expect(screen.getByText('€9.76')).toBeTruthy();
    expect(screen.getByText('€2.24')).toBeTruthy();
    expect(screen.getByText('€12.00')).toBeTruthy();
    expect(screen.getByText('Rita S. · 5 sessions')).toBeTruthy();
    expect(screen.getByText(`Bought on ${fmt.day('2026-03-04T09:08:00Z')}`)).toBeTruthy();
    expect(screen.getByText(`Session on ${fmt.sessionTime('2026-10-13T09:30:00Z')}`)).toBeTruthy();
    // Only the invoice that has a receipt offers one.
    expect(screen.getAllByRole('button', { name: /^Download receipt/ })).toHaveLength(1);
  });

  it('shows an invoice date as the same calendar day in every timezone', () => {
    for (const timeZone of ['Pacific/Auckland', 'Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
      const there = createEarningsFormatter({ locale: 'en', timeZone, currency: 'EUR' });
      expect(there.calendarDay('2026-12-02')).toBe(fmt.calendarDay('2026-12-02'));
    }
    expect(fmt.calendarDay('2026-12-02')).toMatch(/\b2\b.*2026/);
  });

  it('does not add up amounts in different currencies', async () => {
    await renderInvoices([invoices[0], { ...invoices[1], currency: 'usd' }]);
    expect(screen.getByText('2 invoices')).toBeTruthy();
    expect(screen.queryByText(/with VAT/)).toBeNull();
  });

  it('says so when the period has no invoices, or they could not be loaded', async () => {
    await renderInvoices([]);
    expect(screen.getByText('No invoices dated in 2026.')).toBeTruthy();

    await renderInvoices(null);
    expect(
      screen.getByText("The invoices couldn't be loaded. Reload the page to try again."),
    ).toBeTruthy();
  });

  it('links a record to its invoice, and shows nothing when it has none', async () => {
    const t = (await getTranslations({
      locale: 'en',
      namespace: 'earnings',
    })) as unknown as EarningsTranslator;
    const links = {
      byTransferId: { 7: { id: 'invoice-90', number: 'FT ELEVA/90' } },
      byPackPurchaseId: { 'pack-1': { id: 'invoice-19', number: 'FT ELEVA/19' } },
    };

    const { container, rerender } = render(
      <RecordInvoiceLink record={{ transferId: 7, packPurchaseId: null }} links={links} t={t} />,
    );
    expect(screen.getByRole('button', { name: 'Download invoice FT ELEVA/90 (PDF)' })).toBeTruthy();

    rerender(
      <RecordInvoiceLink
        record={{ transferId: null, packPurchaseId: 'pack-1' }}
        links={links}
        t={t}
      />,
    );
    expect(screen.getByText('FT ELEVA/19')).toBeTruthy();

    rerender(
      <RecordInvoiceLink record={{ transferId: 8, packPurchaseId: null }} links={links} t={t} />,
    );
    expect(container.textContent).toBe('');
  });
});

describe('InvoiceDownloadButton', () => {
  const button = (
    <InvoiceDownloadButton
      invoiceId="invoice-90"
      kind="receipt"
      label="RC ELEVA/90"
      ariaLabel="Download receipt RC ELEVA/90 (PDF)"
      errorMessage="Try again in a minute."
    />
  );

  it('downloads the file through the app', async () => {
    const createObjectURL = jest.fn(() => 'blob:fake');
    const revokeObjectURL = jest.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      headers: { get: () => 'attachment; filename="RC-ELEVA-90.pdf"' },
      blob: async () => new Blob(['%PDF']),
    } as unknown as Response);

    render(button);
    fireEvent.click(screen.getByRole('button'));

    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:fake'));
    expect(fetchMock).toHaveBeenCalledWith('/api/invoices/invoice-90/pdf?kind=receipt');
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('shows a message when the file is not available', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 503 } as unknown as Response);
    render(button);
    fireEvent.click(screen.getByRole('button'));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Try again in a minute.'));
  });
});
