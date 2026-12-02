import {
  billingProfileSchema,
  GENERIC_CONSUMER_NIF,
  isBillingProfileComplete,
  isValidPortugueseNif,
  isValidPostcode,
  isValidTaxId,
  normalizeTaxId,
} from '@/lib/invoicing/billing-profile';

const valid = {
  legalName: ' Ana Silva ',
  taxId: '123 456 789',
  addressLine: 'Rua das Flores 10',
  postcode: '1000-001',
  city: 'Lisboa',
  country: 'PT' as const,
  invoiceEmail: ' Ana@Example.com ',
};

describe('Portuguese NIF', () => {
  it('accepts numbers whose control digit is right', () => {
    expect(isValidPortugueseNif('123456789')).toBe(true);
    expect(isValidPortugueseNif('515001708')).toBe(true);
    expect(isValidPortugueseNif('999999990')).toBe(true);
    expect(isValidPortugueseNif('PT 515 001 708')).toBe(true);
  });

  it('refuses a wrong control digit, the wrong length, or letters', () => {
    expect(isValidPortugueseNif('123456780')).toBe(false);
    expect(isValidPortugueseNif('12345678')).toBe(false);
    expect(isValidPortugueseNif('1234567890')).toBe(false);
    expect(isValidPortugueseNif('12345678A')).toBe(false);
    expect(isValidPortugueseNif('023456789')).toBe(false);
    expect(isValidPortugueseNif('')).toBe(false);
  });
});

describe('tax numbers and postcodes by country', () => {
  it('normalizes spaces, dots and dashes away', () => {
    expect(normalizeTaxId(' es-b.1234 5678 ')).toBe('ESB12345678');
  });

  it('checks the control digit only for Portugal', () => {
    expect(isValidTaxId('123456789', 'PT')).toBe(true);
    expect(isValidTaxId('123456780', 'PT')).toBe(false);
    expect(isValidTaxId('B12345678', 'ES')).toBe(true);
    expect(isValidTaxId('ab', 'ES')).toBe(false);
    expect(isValidTaxId('B1234$678', 'ES')).toBe(false);
  });

  it('refuses the "Consumidor final" number: it identifies nobody', () => {
    expect(isValidPortugueseNif(GENERIC_CONSUMER_NIF)).toBe(true);
    expect(isValidTaxId('999999990', 'PT')).toBe(false);
    expect(isValidTaxId('PT 999 999 990', 'PT')).toBe(false);
    expect(billingProfileSchema.safeParse({ ...valid, taxId: '999999990' }).success).toBe(false);
  });

  it('wants 1234-567 in Portugal and something short elsewhere', () => {
    expect(isValidPostcode('1000-001', 'PT')).toBe(true);
    expect(isValidPostcode('1000001', 'PT')).toBe(false);
    expect(isValidPostcode('28001', 'ES')).toBe(true);
    expect(isValidPostcode('1', 'ES')).toBe(false);
  });
});

describe('billingProfileSchema', () => {
  it('trims, lowercases the email and normalizes the tax number', () => {
    const parsed = billingProfileSchema.parse(valid);
    expect(parsed).toEqual({
      legalName: 'Ana Silva',
      taxId: '123456789',
      addressLine: 'Rua das Flores 10',
      postcode: '1000-001',
      city: 'Lisboa',
      country: 'PT',
      invoiceEmail: 'ana@example.com',
    });
  });

  it('stores a Portuguese NIF without the country prefix, and leaves other numbers alone', () => {
    expect(billingProfileSchema.parse({ ...valid, taxId: 'PT 515 001 708' }).taxId).toBe(
      '515001708',
    );
    expect(
      billingProfileSchema.parse({
        ...valid,
        country: 'ES',
        taxId: 'es-b1234567',
        postcode: '28001',
      }).taxId,
    ).toBe('ESB1234567');
  });

  it('names the field that is wrong', () => {
    const failed = (overrides: Partial<Record<keyof typeof valid, string>>) => {
      const result = billingProfileSchema.safeParse({ ...valid, ...overrides });
      return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'));
    };
    expect(failed({ taxId: '123456780' })).toEqual(['taxId']);
    expect(failed({ postcode: '1000' })).toEqual(['postcode']);
    expect(failed({ invoiceEmail: 'not-an-email' })).toEqual(['invoiceEmail']);
    expect(failed({ legalName: ' ' })).toEqual(['legalName']);
    expect(failed({ country: 'XX' })).toEqual(['country']);
    expect(failed({ country: '' })).toEqual(['country']);
  });

  it('tells complete details from incomplete ones', () => {
    expect(isBillingProfileComplete(valid)).toBe(true);
    expect(isBillingProfileComplete({ ...valid, addressLine: '' })).toBe(false);
  });
});
