import { db } from '@/drizzle/db';
import { createEvent, updateEvent } from '@/server/actions/events';

/**
 * createEvent / updateEvent save the event and its Stripe product in one
 * server action, and undo the Stripe part when the database write fails.
 */

const mockStripe = {
  products: { create: jest.fn(), update: jest.fn() },
  prices: { create: jest.fn(), update: jest.fn(), list: jest.fn() },
};
jest.mock('@/lib/integrations/stripe', () => ({ getServerStripe: async () => mockStripe }));
const mockCheckBotId = jest.fn();
jest.mock('botid/server', () => ({ checkBotId: () => mockCheckBotId() }));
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

const mockInsertReturning = jest.fn();
const mockInsertValues = jest.fn(() => ({ returning: mockInsertReturning }));
const mockSelectExecute = jest.fn();
const mockUpdateReturning = jest.fn();
const mockUpdateSet = jest.fn(() => ({ where: () => ({ returning: mockUpdateReturning }) }));
jest.mock('@/drizzle/db', () => ({
  db: {
    insert: jest.fn(() => ({ values: mockInsertValues })),
    select: jest.fn(() => ({ from: () => ({ where: () => ({ execute: mockSelectExecute }) }) })),
    update: jest.fn(() => ({ set: mockUpdateSet })),
  },
}));

type EventInput = Parameters<typeof createEvent>[0];

const paidEvent = {
  name: 'Physio',
  slug: 'physio',
  durationInMinutes: 60,
  isActive: true,
  price: 8000,
  currency: 'eur',
} as EventInput;

const storedEvent = {
  id: 'evt_1',
  clerkUserId: 'user_123',
  name: 'Old name',
  slug: 'physio',
  description: 'Old description',
  durationInMinutes: 60,
  isActive: true,
  price: 6000,
  currency: 'eur',
  stripeProductId: 'prod_existing',
  stripePriceId: 'price_old',
};

describe('event server actions with Stripe', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockCheckBotId.mockResolvedValue({ isBot: false });
    mockGetAuthorizedExpertId.mockResolvedValue('user_123');
    mockStripe.products.create.mockResolvedValue({ id: 'prod_new' });
    mockStripe.products.update.mockResolvedValue({});
    mockStripe.prices.create.mockResolvedValue({ id: 'price_new' });
    mockStripe.prices.update.mockResolvedValue({});
    mockStripe.prices.list.mockResolvedValue({ data: [] });
    mockInsertReturning.mockResolvedValue([{ id: 'evt_new', userId: 'user_123' }]);
    mockSelectExecute.mockResolvedValue([storedEvent]);
    mockUpdateReturning.mockResolvedValue([{ id: 'evt_1', userId: 'user_123' }]);
  });

  describe('createEvent', () => {
    it('refuses bots before touching Stripe', async () => {
      mockCheckBotId.mockResolvedValue({ isBot: true });

      await expect(createEvent(paidEvent)).resolves.toMatchObject({
        error: true,
        code: 'botDetected',
      });
      expect(mockStripe.products.create).not.toHaveBeenCalled();
    });

    it('refuses non-experts before touching Stripe', async () => {
      mockGetAuthorizedExpertId.mockResolvedValue(null);

      await expect(createEvent(paidEvent)).resolves.toMatchObject({
        error: true,
        code: 'notAuthorized',
      });
      expect(mockStripe.products.create).not.toHaveBeenCalled();
      expect(db.insert).not.toHaveBeenCalled();
    });

    it('creates the product for the expert and saves its ids on the event', async () => {
      const result = await createEvent(paidEvent);

      expect(result).toEqual({ error: false, eventId: 'evt_new' });
      expect(mockStripe.products.create).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Physio', metadata: { clerkUserId: 'user_123' } }),
      );
      expect(mockStripe.prices.create).toHaveBeenCalledWith(
        expect.objectContaining({ product: 'prod_new', unit_amount: 8000, currency: 'eur' }),
      );
      expect(mockInsertValues).toHaveBeenCalledWith(
        expect.objectContaining({
          clerkUserId: 'user_123',
          stripeProductId: 'prod_new',
          stripePriceId: 'price_new',
        }),
      );
    });

    it('does not create a Stripe product for a free event', async () => {
      await createEvent({ ...paidEvent, price: 0 });

      expect(mockStripe.products.create).not.toHaveBeenCalled();
      expect(mockInsertValues).toHaveBeenCalledWith(
        expect.objectContaining({ stripeProductId: undefined, stripePriceId: undefined }),
      );
    });

    it('saves nothing when Stripe fails', async () => {
      mockStripe.products.create.mockRejectedValue(new Error('stripe down'));

      await expect(createEvent(paidEvent)).resolves.toMatchObject({
        error: true,
        code: 'stripeFailed',
      });
      expect(db.insert).not.toHaveBeenCalled();
    });

    it('archives the product when its price cannot be created', async () => {
      mockStripe.prices.create.mockRejectedValue(new Error('bad price'));

      await expect(createEvent(paidEvent)).resolves.toMatchObject({ code: 'stripeFailed' });
      expect(mockStripe.products.update).toHaveBeenCalledWith('prod_new', { active: false });
      expect(db.insert).not.toHaveBeenCalled();
    });

    it('archives the new product when the event cannot be saved', async () => {
      mockInsertReturning.mockRejectedValue(new Error('db down'));

      await expect(createEvent(paidEvent)).resolves.toMatchObject({
        error: true,
        code: 'saveFailed',
      });
      expect(mockStripe.products.update).toHaveBeenCalledWith('prod_new', { active: false });
    });
  });

  describe('updateEvent', () => {
    it("refuses an event that isn't the expert's", async () => {
      mockSelectExecute.mockResolvedValue([]);

      await expect(updateEvent('evt_other', paidEvent)).resolves.toMatchObject({
        error: true,
        code: 'notFound',
      });
      expect(mockStripe.products.update).not.toHaveBeenCalled();
      expect(mockStripe.prices.create).not.toHaveBeenCalled();
    });

    it('keeps the product, adds a price, and retires the old prices after saving', async () => {
      mockStripe.prices.list.mockResolvedValue({
        data: [{ id: 'price_old' }, { id: 'price_leftover' }, { id: 'price_new' }],
      });

      const result = await updateEvent('evt_1', paidEvent);

      expect(result).toEqual({ error: false, eventId: 'evt_1' });
      expect(mockStripe.products.create).not.toHaveBeenCalled();
      expect(mockStripe.prices.create).toHaveBeenCalledWith(
        expect.objectContaining({ product: 'prod_existing', unit_amount: 8000 }),
      );
      expect(mockUpdateSet).toHaveBeenCalledWith(
        expect.objectContaining({ stripeProductId: 'prod_existing', stripePriceId: 'price_new' }),
      );
      expect(mockStripe.prices.update).toHaveBeenCalledWith('price_old', { active: false });
      expect(mockStripe.prices.update).toHaveBeenCalledWith('price_leftover', { active: false });
      expect(mockStripe.prices.update).not.toHaveBeenCalledWith('price_new', expect.anything());
    });

    it('creates a product when a free event becomes paid', async () => {
      mockSelectExecute.mockResolvedValue([
        { ...storedEvent, price: 0, stripeProductId: null, stripePriceId: null },
      ]);

      await updateEvent('evt_1', paidEvent);

      expect(mockStripe.products.create).toHaveBeenCalled();
      expect(mockUpdateSet).toHaveBeenCalledWith(
        expect.objectContaining({ stripeProductId: 'prod_new', stripePriceId: 'price_new' }),
      );
    });

    it('keeps the stored product and price when the event becomes free', async () => {
      await updateEvent('evt_1', { ...paidEvent, price: 0 });

      expect(mockStripe.prices.create).not.toHaveBeenCalled();
      expect(mockUpdateSet).toHaveBeenCalledWith(
        expect.objectContaining({ stripeProductId: 'prod_existing', stripePriceId: 'price_old' }),
      );
    });

    it('ignores Stripe ids sent from the browser', async () => {
      await updateEvent('evt_1', {
        ...paidEvent,
        stripeProductId: 'prod_victim',
        stripePriceId: 'price_victim',
      });

      expect(mockUpdateSet).toHaveBeenCalledWith(
        expect.objectContaining({ stripeProductId: 'prod_existing', stripePriceId: 'price_new' }),
      );
    });

    it('saves nothing when Stripe fails', async () => {
      mockStripe.prices.create.mockRejectedValue(new Error('stripe down'));

      await expect(updateEvent('evt_1', paidEvent)).resolves.toMatchObject({
        error: true,
        code: 'stripeFailed',
      });
      expect(db.update).not.toHaveBeenCalled();
    });

    it('turns off the new price and restores the product when the event cannot be saved', async () => {
      mockUpdateReturning.mockResolvedValue([]);

      await expect(updateEvent('evt_1', paidEvent)).resolves.toMatchObject({
        error: true,
        code: 'saveFailed',
      });
      expect(mockStripe.prices.update).toHaveBeenCalledWith('price_new', { active: false });
      expect(mockStripe.prices.update).not.toHaveBeenCalledWith('price_old', expect.anything());
      expect(mockStripe.products.update).toHaveBeenLastCalledWith('prod_existing', {
        name: 'Old name',
        description: 'Old description',
      });
    });

    it('archives a product created during a failed update', async () => {
      mockSelectExecute.mockResolvedValue([
        { ...storedEvent, price: 0, stripeProductId: null, stripePriceId: null },
      ]);
      mockUpdateReturning.mockRejectedValue(new Error('db down'));

      await expect(updateEvent('evt_1', paidEvent)).resolves.toMatchObject({
        code: 'saveFailed',
      });
      expect(mockStripe.products.update).toHaveBeenCalledWith('prod_new', { active: false });
    });
  });
});
