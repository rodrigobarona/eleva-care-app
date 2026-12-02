import {
  addressLine,
  type CheckoutSessionBilling,
  clientBillingDetailsFromCheckout,
  countryNamer,
  normalizeClientTaxId,
  toClientInvoiceData,
} from '@/lib/payments/client-billing-details';

const countryName = countryNamer('en-GB');

function checkout(overrides: Partial<CheckoutSessionBilling> = {}): CheckoutSessionBilling {
  return {
    id: 'cs_1',
    payment_status: 'paid',
    amount_total: 7000,
    currency: 'eur',
    payment_intent: 'pi_1',
    custom_fields: [{ key: 'nif', text: { value: ' 123 456 789 ' } }],
    customer_details: {
      name: ' Ana Silva ',
      address: {
        line1: 'Rua das Flores 10',
        line2: '2.º Esq',
        postal_code: '1000-001',
        city: 'Lisboa',
        state: 'Lisboa',
        country: 'pt',
      },
      tax_ids: [],
    },
    ...overrides,
  };
}

describe('clientBillingDetailsFromCheckout', () => {
  it('reads what the client typed at checkout, and what they paid', () => {
    expect(clientBillingDetailsFromCheckout(checkout())).toEqual({
      checkoutSessionId: 'cs_1',
      paymentIntentId: 'pi_1',
      amountTotal: 7000,
      currency: 'eur',
      taxId: '123456789',
      billingName: 'Ana Silva',
      addressLine1: 'Rua das Flores 10',
      addressLine2: '2.º Esq',
      postcode: '1000-001',
      city: 'Lisboa',
      region: 'Lisboa',
      country: 'PT',
    });
  });

  it('reads the number from the pack checkout too (a numeric field)', () => {
    const details = clientBillingDetailsFromCheckout(
      checkout({ custom_fields: [{ key: 'nif', text: null, numeric: { value: '515001708' } }] }),
    );
    expect(details?.taxId).toBe('515001708');
  });

  it('does not reach for an older number when the field was left empty', () => {
    // Stripe can carry a number the client gave on an earlier checkout.
    const details = clientBillingDetailsFromCheckout(
      checkout({
        custom_fields: [{ key: 'nif', text: { value: '' } }],
        customer_details: { name: 'Ana Silva', tax_ids: [{ value: 'PT123456789' }] },
      }),
    );
    expect(details?.taxId).toBe('');
  });

  it('reads the number older checkouts collected through Stripe', () => {
    const details = clientBillingDetailsFromCheckout(
      checkout({
        custom_fields: [],
        customer_details: { name: 'Ana Silva', tax_ids: [{ value: 'PT123456789' }] },
      }),
    );
    expect(details).toMatchObject({ taxId: '123456789', addressLine1: '', country: '' });
  });

  it('keeps an empty tax number when the client left none, or typed the generic one', () => {
    const none = checkout({ custom_fields: [{ key: 'nif', text: { value: null } }] });
    expect(clientBillingDetailsFromCheckout(none)?.taxId).toBe('');

    const generic = checkout({ custom_fields: [{ key: 'nif', text: { value: '999 999 990' } }] });
    expect(clientBillingDetailsFromCheckout(generic)?.taxId).toBe('');

    const otherField = checkout({
      custom_fields: [{ key: 'other', text: { value: '123456789' } }],
    });
    expect(clientBillingDetailsFromCheckout(otherField)?.taxId).toBe('');
  });

  it('accepts the payment as an object, or its absence', () => {
    expect(
      clientBillingDetailsFromCheckout(checkout({ payment_intent: { id: 'pi_2' } }))
        ?.paymentIntentId,
    ).toBe('pi_2');
    expect(
      clientBillingDetailsFromCheckout(checkout({ payment_intent: null }))?.paymentIntentId,
    ).toBeNull();
  });

  it('keeps nothing unless something was charged', () => {
    // A session booked with a pack code: "paid", but with a total of zero.
    expect(clientBillingDetailsFromCheckout(checkout({ amount_total: 0 }))).toBeNull();
    expect(clientBillingDetailsFromCheckout(checkout({ amount_total: null }))).toBeNull();
    // A Multibanco voucher that isn't paid yet.
    expect(clientBillingDetailsFromCheckout(checkout({ payment_status: 'unpaid' }))).toBeNull();
    expect(
      clientBillingDetailsFromCheckout(checkout({ payment_status: 'no_payment_required' })),
    ).toBeNull();
    expect(clientBillingDetailsFromCheckout({ id: 'cs_3' })).toBeNull();
  });
});

describe('normalizeClientTaxId', () => {
  it('drops spaces and punctuation, and the PT prefix of a Portuguese number', () => {
    expect(normalizeClientTaxId(' 123.456-789 ')).toBe('123456789');
    expect(normalizeClientTaxId('pt 123 456 789')).toBe('123456789');
    // A Spanish number keeps its letters; "PT" is only dropped before nine digits.
    expect(normalizeClientTaxId('es-b1234567')).toBe('ESB1234567');
    expect(normalizeClientTaxId('PT12345')).toBe('PT12345');
    expect(normalizeClientTaxId(null)).toBe('');
  });
});

describe('addressLine', () => {
  const full = clientBillingDetailsFromCheckout(checkout())!;

  it('writes the address on one line, without repeating the city as region', () => {
    expect(addressLine(full, countryName)).toBe(
      'Rua das Flores 10, 2.º Esq, 1000-001 Lisboa, Portugal',
    );
    expect(addressLine({ ...full, region: 'Estremadura', addressLine2: '' }, countryName)).toBe(
      'Rua das Flores 10, 1000-001 Lisboa, Estremadura, Portugal',
    );
  });

  it('does not call a country alone an address', () => {
    const countryOnly = { ...full, addressLine1: '', addressLine2: '', postcode: '', city: '' };
    expect(addressLine(countryOnly, countryName)).toBeNull();
  });

  it('shows the code of a country it has no name for', () => {
    expect(countryNamer('en-GB')('PT')).toBe('Portugal');
    expect(countryNamer('en-GB')('not a code')).toBe('not a code');
  });
});

describe('toClientInvoiceData', () => {
  const money = (amount: number, currency: string) => `${(amount / 100).toFixed(2)} ${currency}`;
  const base = {
    kind: 'session' as const,
    clientName: 'Ana Silva',
    serviceName: 'Pelvic health consult',
    date: '03/12/2026',
    money,
    countryName,
  };
  const details = { ...clientBillingDetailsFromCheckout(checkout())!, amountRefunded: 0 };

  it('puts together what the window shows, with the amount Stripe charged', () => {
    expect(toClientInvoiceData({ ...base, details })).toEqual({
      kind: 'session',
      clientName: 'Ana Silva',
      taxId: '123456789',
      paymentName: null,
      address: 'Rua das Flores 10, 2.º Esq, 1000-001 Lisboa, Portugal',
      serviceName: 'Pelvic health consult',
      date: '03/12/2026',
      amount: '70.00 EUR',
      refunded: null,
    });
  });

  it('says what was refunded since', () => {
    expect(
      toClientInvoiceData({ ...base, details: { ...details, amountRefunded: 2000 } }),
    ).toMatchObject({ amount: '70.00 EUR', refunded: '20.00 EUR' });
  });

  it('shows the name on the payment only when someone else paid', () => {
    const sameInOtherCase = { ...details, billingName: ' ANA SILVA ' };
    expect(toClientInvoiceData({ ...base, details: sameInOtherCase }).paymentName).toBeNull();

    const partner = { ...details, billingName: 'João Silva' };
    expect(toClientInvoiceData({ ...base, details: partner }).paymentName).toBe('João Silva');
  });

  it('has no tax number or address when the client gave none', () => {
    const bare = {
      ...details,
      taxId: '',
      addressLine1: '',
      addressLine2: '',
      postcode: '',
      city: '',
    };
    expect(toClientInvoiceData({ ...base, details: bare })).toMatchObject({
      taxId: null,
      address: null,
    });
  });
});
