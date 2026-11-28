import { db } from '@/drizzle/db';
import { stripe } from '@/lib/integrations/stripe';
import { ensureEventStripeProduct } from '@/lib/payments/event-product';

jest.mock('@/lib/integrations/stripe', () => ({
  stripe: {
    products: { create: jest.fn(), retrieve: jest.fn(), update: jest.fn() },
  },
}));

const mockWhere = jest.fn();
const mockSet = jest.fn(() => ({ where: mockWhere }));
jest.mock('@/drizzle/db', () => ({
  db: { update: jest.fn(() => ({ set: mockSet })) },
}));

const createProduct = stripe.products.create as unknown as jest.Mock;
const retrieveProduct = stripe.products.retrieve as unknown as jest.Mock;
const updateProduct = stripe.products.update as unknown as jest.Mock;

const event = {
  id: 'evt-uuid',
  name: 'Physical therapy',
  clerkUserId: 'user_expert',
  stripeProductId: null as string | null,
};

describe('ensureEventStripeProduct', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    createProduct.mockResolvedValue({ id: 'prod_new', active: true });
  });

  it('creates and saves a product when the event has none', async () => {
    const id = await ensureEventStripeProduct(event);

    expect(id).toBe('prod_new');
    expect(createProduct).toHaveBeenCalledWith(
      { name: 'Physical therapy', metadata: { eventId: 'evt-uuid', clerkUserId: 'user_expert' } },
      { idempotencyKey: 'event-product:evt-uuid:none' },
    );
    expect(db.update).toHaveBeenCalled();
    expect(mockSet).toHaveBeenCalledWith({ stripeProductId: 'prod_new' });
  });

  it('reuses an active existing product without writing anything', async () => {
    retrieveProduct.mockResolvedValue({ id: 'prod_old', active: true });

    const id = await ensureEventStripeProduct({ ...event, stripeProductId: 'prod_old' });

    expect(id).toBe('prod_old');
    expect(createProduct).not.toHaveBeenCalled();
    expect(updateProduct).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });

  it('re-activates an archived product', async () => {
    retrieveProduct.mockResolvedValue({ id: 'prod_old', active: false });

    const id = await ensureEventStripeProduct({ ...event, stripeProductId: 'prod_old' });

    expect(id).toBe('prod_old');
    expect(updateProduct).toHaveBeenCalledWith('prod_old', { active: true });
  });

  it('replaces a product that no longer exists in Stripe', async () => {
    retrieveProduct.mockRejectedValue(
      Object.assign(new Error('No such product'), { code: 'resource_missing' }),
    );

    const id = await ensureEventStripeProduct({ ...event, stripeProductId: 'prod_gone' });

    expect(id).toBe('prod_new');
    expect(createProduct).toHaveBeenCalledWith(expect.anything(), {
      idempotencyKey: 'event-product:evt-uuid:prod_gone',
    });
  });

  it('rethrows other Stripe errors', async () => {
    retrieveProduct.mockRejectedValue(new Error('Stripe unavailable'));

    await expect(
      ensureEventStripeProduct({ ...event, stripeProductId: 'prod_old' }),
    ).rejects.toThrow('Stripe unavailable');
    expect(createProduct).not.toHaveBeenCalled();
  });
});
