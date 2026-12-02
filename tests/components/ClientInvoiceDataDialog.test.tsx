import { ClientInvoiceDataDialog } from '@/components/features/invoicing/ClientInvoiceDataDialog';
import type { ClientInvoiceData } from '@/lib/payments/client-billing-details';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { toast } from 'sonner';

jest.mock('sonner', () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}));

const writeText = jest.fn();

const data: ClientInvoiceData = {
  kind: 'session',
  clientName: 'Ana Silva',
  taxId: '123456789',
  paymentName: null,
  address: 'Rua das Flores 10, 1000-001 Lisboa, Portugal',
  serviceName: 'Pelvic health consult',
  date: '2026-12-03',
  amount: '€70.00',
  refunded: null,
};

function open(invoiceData: ClientInvoiceData) {
  render(<ClientInvoiceDataDialog data={invoiceData} />);
  fireEvent.click(
    screen.getByRole('button', { name: `Invoice data for ${invoiceData.clientName}` }),
  );
}

const text = () => screen.getByText(/^Client: /).textContent;

beforeEach(() => {
  jest.clearAllMocks();
  writeText.mockResolvedValue(undefined);
  Object.assign(navigator, { clipboard: { writeText } });
});

describe('ClientInvoiceDataDialog', () => {
  it('shows what the client gave and a text ready to paste', () => {
    open(data);

    expect(screen.getByText('Data for your invoice')).toBeTruthy();
    expect(screen.getByText('123456789')).toBeTruthy();
    expect(screen.getByText('Rua das Flores 10, 1000-001 Lisboa, Portugal')).toBeTruthy();
    expect(text()).toBe(
      [
        'Client: Ana Silva',
        'NIF: 123456789',
        'Address: Rua das Flores 10, 1000-001 Lisboa, Portugal',
        'Description: Pelvic health consult (session on 2026-12-03)',
        'Amount: €70.00',
      ].join('\n'),
    );
    expect(screen.queryByText(/Consumidor final/)).toBeNull();
    expect(screen.queryByText('Name on the payment')).toBeNull();
  });

  it('copies the whole text, or the tax number alone', async () => {
    open(data);

    fireEvent.click(screen.getByRole('button', { name: 'Copy text' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Copied.'));
    expect(writeText).toHaveBeenLastCalledWith(text());

    fireEvent.click(screen.getByRole('button', { name: 'Copy the tax number' }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith('123456789'));
  });

  it('says so when the text could not be copied', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    open(data);
    fireEvent.click(screen.getByRole('button', { name: 'Copy text' }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Couldn't copy. Select the text and copy it by hand.",
      ),
    );
  });

  it('uses "Consumidor final" when the client left no tax number or address', () => {
    open({ ...data, taxId: null, address: null });

    expect(
      screen.getByText(
        'The client left no tax number. Invoice as "Consumidor final" (NIF 999999990).',
      ),
    ).toBeTruthy();
    expect(screen.getAllByText('Not given')).toHaveLength(2);
    expect(text()).toBe(
      [
        'Client: Ana Silva',
        'NIF: 999999990 (Consumidor final)',
        'Description: Pelvic health consult (session on 2026-12-03)',
        'Amount: €70.00',
      ].join('\n'),
    );
    expect(screen.queryByRole('button', { name: 'Copy the tax number' })).toBeNull();
  });

  it('describes a pack sale, and shows who paid when it was someone else', () => {
    open({ ...data, kind: 'pack', serviceName: '5 sessions', paymentName: 'João Silva' });

    expect(screen.getByText('Name on the payment')).toBeTruthy();
    expect(screen.getByText('João Silva')).toBeTruthy();
    expect(text()).toContain('Description: 5 sessions (pack bought on 2026-12-03)');
    // The text names both: the tax number and address are the payer's.
    expect(text()).toContain('Client: Ana Silva\nName on the payment: João Silva\nNIF: 123456789');
  });

  it('shows what was refunded, in the window and in the text', () => {
    open({ ...data, refunded: '€20.00' });

    expect(screen.getByText('Refunded')).toBeTruthy();
    expect(text()).toContain('Amount: €70.00\nRefunded: €20.00');
  });
});
