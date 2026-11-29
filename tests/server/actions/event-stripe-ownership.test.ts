import { db } from '@/drizzle/db';
import { createEvent } from '@/server/actions/events';

const mockStripe = {
  products: { retrieve: jest.fn() },
  prices: { retrieve: jest.fn() },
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
jest.mock('@/drizzle/db', () => ({ db: { insert: jest.fn() } }));

const eventInput = {
  name: 'Physio',
  slug: 'physio',
  durationInMinutes: 60,
  isActive: true,
  price: 8000,
  currency: 'eur',
};

describe('createEvent Stripe product ownership', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockGetAuthorizedExpertId.mockResolvedValue('user_123');
  });

  it('refuses a signed-in user who is not an expert', async () => {
    mockGetAuthorizedExpertId.mockResolvedValue(null);

    const result = await createEvent({
      ...eventInput,
      stripeProductId: 'prod_mine',
      stripePriceId: 'price_mine',
    } as Parameters<typeof createEvent>[0]);

    expect(result).toMatchObject({ error: true });
    expect(mockStripe.products.retrieve).not.toHaveBeenCalled();
    expect(db.insert).not.toHaveBeenCalled();
  });

  it("refuses to attach another expert's Stripe product", async () => {
    // tests/setup.ts signs the caller in as user_123
    mockStripe.products.retrieve.mockResolvedValue({ metadata: { clerkUserId: 'user_victim' } });

    const result = await createEvent({
      ...eventInput,
      stripeProductId: 'prod_victim',
      stripePriceId: 'price_victim',
    } as Parameters<typeof createEvent>[0]);

    expect(result).toMatchObject({ error: true });
    expect(db.insert).not.toHaveBeenCalled();
  });

  it("refuses a price that doesn't belong to the product", async () => {
    mockStripe.products.retrieve.mockResolvedValue({ metadata: { clerkUserId: 'user_123' } });
    mockStripe.prices.retrieve.mockResolvedValue({ product: 'prod_other' });

    const result = await createEvent({
      ...eventInput,
      stripeProductId: 'prod_mine',
      stripePriceId: 'price_victim',
    } as Parameters<typeof createEvent>[0]);

    expect(result).toMatchObject({ error: true });
    expect(db.insert).not.toHaveBeenCalled();
  });
});
