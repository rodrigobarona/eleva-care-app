import { db } from '@/drizzle/db';
import { isExpert } from '@/lib/auth/roles.server';
import { createStripeProduct, updateStripeProduct } from '@/server/actions/stripe';
import { auth } from '@clerk/nextjs/server';

const mockStripe = {
  products: { create: jest.fn(), update: jest.fn() },
  prices: { create: jest.fn(), update: jest.fn(), list: jest.fn() },
};
jest.mock('@/lib/integrations/stripe', () => ({ getServerStripe: async () => mockStripe }));
jest.mock('@/lib/auth/roles.server', () => ({ isExpert: jest.fn() }));
jest.mock('@/drizzle/db', () => ({ db: { query: { EventTable: { findFirst: jest.fn() } } } }));

const mockAuth = auth as unknown as jest.Mock;
const mockIsExpert = isExpert as unknown as jest.Mock;
const findEvent = db.query.EventTable.findFirst as unknown as jest.Mock;

const productInput = { name: 'Physio', price: 8000, currency: 'eur' };

describe('Stripe product server actions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockAuth.mockResolvedValue({ userId: 'user_expert' });
    mockIsExpert.mockResolvedValue(true);
    mockStripe.products.create.mockResolvedValue({ id: 'prod_1' });
    mockStripe.prices.create.mockResolvedValue({ id: 'price_new' });
    mockStripe.prices.list.mockResolvedValue({ data: [] });
  });

  it('refuses to create a product when signed out', async () => {
    mockAuth.mockResolvedValue({ userId: null });
    await expect(createStripeProduct(productInput)).resolves.toEqual({
      error: 'Not authenticated',
    });
    expect(mockStripe.products.create).not.toHaveBeenCalled();
  });

  it('refuses to create a product for a non-expert', async () => {
    mockIsExpert.mockResolvedValue(false);
    await expect(createStripeProduct(productInput)).resolves.toEqual({ error: 'Not authorized' });
    expect(mockStripe.products.create).not.toHaveBeenCalled();
  });

  it('creates the product for the signed-in expert', async () => {
    await createStripeProduct(productInput);
    expect(mockStripe.products.create).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: { clerkUserId: 'user_expert' } }),
    );
  });

  it("refuses to update a product that isn't one of the expert's events", async () => {
    findEvent.mockResolvedValue(undefined);
    await expect(
      updateStripeProduct({
        ...productInput,
        stripeProductId: 'prod_other',
      }),
    ).resolves.toEqual({ error: 'Product not found' });
    expect(mockStripe.products.update).not.toHaveBeenCalled();
    expect(mockStripe.prices.update).not.toHaveBeenCalled();
  });

  it('keeps only the new price active on the product', async () => {
    findEvent.mockResolvedValue({ id: 'evt' });
    mockStripe.prices.list.mockResolvedValue({
      data: [{ id: 'price_old' }, { id: 'price_leftover' }, { id: 'price_new' }],
    });

    await updateStripeProduct({ ...productInput, stripeProductId: 'prod_1' });

    expect(mockStripe.prices.update).toHaveBeenCalledWith('price_old', { active: false });
    expect(mockStripe.prices.update).toHaveBeenCalledWith('price_leftover', { active: false });
    expect(mockStripe.prices.update).not.toHaveBeenCalledWith('price_new', expect.anything());
  });

  it('refuses updates from a user who is no longer an expert', async () => {
    mockIsExpert.mockResolvedValue(false);
    await expect(
      updateStripeProduct({ ...productInput, stripeProductId: 'prod_1' }),
    ).resolves.toEqual({ error: 'Not authorized' });
  });
});
