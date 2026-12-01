import { db } from '@/drizzle/db';
import { createEvent } from '@/server/actions/events';

const mockStripe = {
  products: { create: jest.fn(), update: jest.fn(), retrieve: jest.fn() },
  prices: { create: jest.fn(), retrieve: jest.fn() },
};
jest.mock('@/lib/integrations/stripe', () => ({ getServerStripe: async () => mockStripe }));
jest.mock('botid/server', () => ({ checkBotId: jest.fn().mockResolvedValue({ isBot: false }) }));
jest.mock('next/headers', () => ({ headers: async () => new Map() }));
jest.mock('@/lib/utils/server/audit', () => ({ logAuditEvent: jest.fn() }));
jest.mock('@/server/actions/expert-setup', () => ({
  checkExpertSetupStatus: jest.fn(),
  markStepComplete: jest.fn(),
}));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }));
const mockGetAuthorizedExpertId = jest.fn<Promise<string | null>, []>();
jest.mock('@/lib/auth/roles.server', () => ({
  getAuthorizedExpertId: () => mockGetAuthorizedExpertId(),
}));
const mockValues = jest.fn(() => ({
  returning: jest.fn().mockResolvedValue([{ id: 'evt_new', userId: 'user_123' }]),
}));
jest.mock('@/drizzle/db', () => ({ db: { insert: jest.fn(() => ({ values: mockValues })) } }));

const eventInput = {
  name: 'Physio',
  slug: 'physio',
  durationInMinutes: 60,
  isActive: true,
  price: 8000,
  currency: 'eur',
};

/**
 * Stripe product and price ids are created on the server; ids sent from the
 * browser are ignored, so an expert can't attach another expert's product.
 */
describe('createEvent Stripe product ownership', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockGetAuthorizedExpertId.mockResolvedValue('user_123');
    mockStripe.products.create.mockResolvedValue({ id: 'prod_mine' });
    mockStripe.prices.create.mockResolvedValue({ id: 'price_mine' });
  });

  it('refuses a signed-in user who is not an expert', async () => {
    mockGetAuthorizedExpertId.mockResolvedValue(null);

    const result = await createEvent({
      ...eventInput,
      stripeProductId: 'prod_mine',
      stripePriceId: 'price_mine',
    } as Parameters<typeof createEvent>[0]);

    expect(result).toMatchObject({ error: true });
    expect(mockStripe.products.create).not.toHaveBeenCalled();
    expect(db.insert).not.toHaveBeenCalled();
  });

  it("never stores another expert's Stripe product sent from the browser", async () => {
    const result = await createEvent({
      ...eventInput,
      stripeProductId: 'prod_victim',
      stripePriceId: 'price_victim',
    } as Parameters<typeof createEvent>[0]);

    expect(result).toEqual({ error: false, eventId: 'evt_new' });
    expect(mockValues).toHaveBeenCalledWith(
      expect.objectContaining({ stripeProductId: 'prod_mine', stripePriceId: 'price_mine' }),
    );
    expect(mockStripe.products.update).not.toHaveBeenCalled();
  });

  it('ignores browser-sent ids on a free event', async () => {
    await createEvent({
      ...eventInput,
      price: 0,
      stripeProductId: 'prod_victim',
      stripePriceId: 'price_victim',
    } as Parameters<typeof createEvent>[0]);

    expect(mockStripe.products.create).not.toHaveBeenCalled();
    expect(mockValues).toHaveBeenCalledWith(
      expect.objectContaining({ stripeProductId: undefined, stripePriceId: undefined }),
    );
  });
});
