import { cancelPackPurchaseForUnpaidSession } from '@/app/api/webhooks/stripe/handlers/payment';
import { db } from '@/drizzle/db';
import { stripe } from '@/lib/integrations/stripe';

const mockWhere = jest.fn();
const mockSet = jest.fn(() => ({ where: mockWhere }));

jest.mock('@/drizzle/db', () => ({
  db: {
    query: { PackPurchaseTable: { findFirst: jest.fn() } },
    update: jest.fn(() => ({ set: mockSet })),
  },
}));

jest.mock('@/lib/integrations/stripe', () => ({
  stripe: { promotionCodes: { update: jest.fn() } },
  withRetry: jest.fn((fn: () => unknown) => fn()),
}));

jest.mock('@/lib/integrations/email/email-service');
jest.mock('@/lib/integrations/email/trigger');

const findPack = db.query.PackPurchaseTable.findFirst as unknown as jest.Mock;
const updatePromo = stripe.promotionCodes.update as unknown as jest.Mock;

const activePack = {
  id: 'pack-purchase-1',
  status: 'active',
  redemptionsUsed: 0,
  maxRedemptions: 5,
  stripePromotionCodeId: 'promo_1',
};

describe('cancelPackPurchaseForUnpaidSession', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  it('cancels a pack issued for an unpaid session and switches its code off', async () => {
    findPack.mockResolvedValue(activePack);

    await expect(cancelPackPurchaseForUnpaidSession('cs_unpaid')).resolves.toBe(true);

    expect(mockSet).toHaveBeenCalledWith({
      status: 'cancelled',
      cancelledAt: expect.any(Date),
      updatedAt: expect.any(Date),
    });
    expect(updatePromo).toHaveBeenCalledWith('promo_1', { active: false });
  });

  it('does nothing when no pack was issued for the session', async () => {
    findPack.mockResolvedValue(undefined);

    await expect(cancelPackPurchaseForUnpaidSession('cs_none')).resolves.toBe(false);
    expect(db.update).not.toHaveBeenCalled();
    expect(updatePromo).not.toHaveBeenCalled();
  });

  it('is idempotent for an already cancelled pack', async () => {
    findPack.mockResolvedValue({ ...activePack, status: 'cancelled' });

    await expect(cancelPackPurchaseForUnpaidSession('cs_unpaid')).resolves.toBe(true);
    expect(db.update).not.toHaveBeenCalled();
    expect(updatePromo).not.toHaveBeenCalled();
  });
});
