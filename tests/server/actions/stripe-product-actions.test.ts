import { db } from '@/drizzle/db';
import { isExpert } from '@/lib/auth/roles.server';
import { createStripeProduct, updateStripeProduct } from '@/server/actions/stripe';
import { auth } from '@clerk/nextjs/server';

const mockStripe = {
  products: { create: jest.fn(), update: jest.fn() },
  prices: { create: jest.fn(), update: jest.fn() },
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

  it('creates the product for the signed-in expert, ignoring a client-sent user id', async () => {
    await createStripeProduct({ ...productInput, clerkUserId: 'user_someone_else' });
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
        stripePriceId: 'price_x',
      }),
    ).resolves.toEqual({ error: 'Product not found' });
    expect(mockStripe.products.update).not.toHaveBeenCalled();
    expect(mockStripe.prices.update).not.toHaveBeenCalled();
  });

  it('retires the price stored on the event, not one sent by the client', async () => {
    findEvent.mockResolvedValue({ id: 'evt', stripePriceId: 'price_stored' });
    await updateStripeProduct({
      ...productInput,
      stripeProductId: 'prod_1',
      stripePriceId: 'price_from_client',
    });
    expect(mockStripe.prices.update).toHaveBeenCalledWith('price_stored', { active: false });
  });
});
