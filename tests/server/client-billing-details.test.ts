import { db } from '@/drizzle/db';
import { alertAdmin } from '@/lib/monitoring/admin-alert';
import {
  loadClientBillingDetails,
  recordClientBillingDetails,
} from '@/server/client-billing-details';

jest.mock('@/drizzle/db', () => ({ db: { insert: jest.fn(), select: jest.fn() } }));
jest.mock('@/lib/monitoring/admin-alert', () => ({ alertAdmin: jest.fn() }));

const insert = db.insert as unknown as jest.Mock;
const select = db.select as unknown as jest.Mock;
const alert = alertAdmin as jest.MockedFunction<typeof alertAdmin>;
const onConflictDoUpdate = jest.fn();
const values = jest.fn(() => ({ onConflictDoUpdate }));

const session = {
  id: 'cs_1',
  payment_status: 'paid',
  amount_total: 7000,
  currency: 'eur',
  payment_intent: 'pi_1',
  custom_fields: [{ key: 'nif', text: { value: '123456789' } }],
  customer_details: { name: 'Ana Silva', address: { country: 'PT' } },
};

beforeEach(() => {
  jest.clearAllMocks();
  alert.mockResolvedValue(undefined);
  onConflictDoUpdate.mockResolvedValue(undefined);
  insert.mockReturnValue({ values });
});

describe('recordClientBillingDetails', () => {
  it('saves the details of a paid checkout under its id', async () => {
    await recordClientBillingDetails(session);

    expect(values).toHaveBeenCalledWith({
      stripeCheckoutSessionId: 'cs_1',
      stripePaymentIntentId: 'pi_1',
      amountTotal: 7000,
      currency: 'eur',
      taxId: '123456789',
      billingName: 'Ana Silva',
      addressLine1: '',
      addressLine2: '',
      postcode: '',
      city: '',
      region: '',
      country: 'PT',
    });
    expect(onConflictDoUpdate).toHaveBeenCalledTimes(1);
    expect(alert).not.toHaveBeenCalled();
  });

  it('saves nothing when nothing was charged', async () => {
    await recordClientBillingDetails({ ...session, amount_total: 0, payment_intent: null });
    await recordClientBillingDetails({ ...session, payment_status: 'unpaid' });
    expect(insert).not.toHaveBeenCalled();
  });

  it('never throws: the payment webhook must not fail because of it', async () => {
    onConflictDoUpdate.mockRejectedValue(new Error('database down'));
    await expect(recordClientBillingDetails(session)).resolves.toBeUndefined();

    insert.mockImplementation(() => {
      throw new Error('relation "client_billing_details" does not exist');
    });
    await expect(recordClientBillingDetails(session)).resolves.toBeUndefined();

    // Even a malformed event object, or a failing alert, is survived.
    alert.mockRejectedValue(new Error('email down'));
    await expect(
      recordClientBillingDetails(
        null as unknown as Parameters<typeof recordClientBillingDetails>[0],
      ),
    ).resolves.toBeUndefined();

    // Each failure is reported, with what to do about it.
    expect(alert).toHaveBeenCalledTimes(3);
    expect(alert.mock.calls[0][0]).toMatchObject({
      key: 'client-billing-details-not-saved',
      details: { checkoutSessionId: 'cs_1' },
    });
  });
});

describe('loadClientBillingDetails', () => {
  it('asks for nothing when there are no checkouts', async () => {
    expect((await loadClientBillingDetails([null, undefined, ''])).size).toBe(0);
    expect(select).not.toHaveBeenCalled();
  });

  it('returns the saved details by checkout', async () => {
    const where = jest.fn().mockResolvedValue([
      {
        stripeCheckoutSessionId: 'cs_1',
        stripePaymentIntentId: 'pi_1',
        amountTotal: 7000,
        currency: 'eur',
        taxId: '123456789',
        billingName: 'Ana Silva',
        addressLine1: 'Rua A 1',
        addressLine2: '',
        postcode: '1000-001',
        city: 'Lisboa',
        region: '',
        country: 'PT',
      },
    ]);
    select.mockReturnValue({ from: () => ({ where }) });

    const details = await loadClientBillingDetails(['cs_1', 'cs_1', null, 'cs_2']);
    expect(where).toHaveBeenCalledTimes(1);
    expect(details.get('cs_1')).toMatchObject({
      checkoutSessionId: 'cs_1',
      paymentIntentId: 'pi_1',
      amountTotal: 7000,
      taxId: '123456789',
    });
    expect(details.has('cs_2')).toBe(false);
  });
});
