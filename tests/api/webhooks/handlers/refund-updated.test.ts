import { handleRefundUpdated } from '@/app/api/webhooks/stripe/handlers/payment';
import { db } from '@/drizzle/db';
import { alertAdmin } from '@/lib/monitoring/admin-alert';
import type Stripe from 'stripe';

const mockSet = jest.fn();
const mockReturning = jest.fn();
jest.mock('@/drizzle/db', () => ({
  db: {
    query: {
      PaymentTransferTable: { findMany: jest.fn() },
      PackPurchaseTable: { findFirst: jest.fn() },
      MeetingTable: { findFirst: jest.fn() },
    },
    update: jest.fn(() => ({
      set: (values: unknown) => {
        mockSet(values);
        return { where: () => ({ returning: (...a: unknown[]) => mockReturning(...a) }) };
      },
    })),
  },
}));
jest.mock('@/lib/integrations/stripe', () => ({ stripe: {}, withRetry: jest.fn() }));
jest.mock('@/lib/integrations/email/email-service');
jest.mock('@/lib/notifications/core', () => ({ createUserNotification: jest.fn() }));
jest.mock('@/lib/integrations/email/trigger');
jest.mock('@/lib/monitoring/admin-alert', () => ({ alertAdmin: jest.fn() }));
jest.mock('@/lib/payments/refund-sync', () => ({ syncRefundedAmounts: jest.fn() }));

const findRows = db.query.PaymentTransferTable.findMany as unknown as jest.Mock;
const findPack = db.query.PackPurchaseTable.findFirst as unknown as jest.Mock;
const findMeeting = db.query.MeetingTable.findFirst as unknown as jest.Mock;

const refund = (status: string) =>
  ({
    id: 're_1',
    status,
    payment_intent: 'pi_1',
    failure_reason: 'expired_or_canceled_card',
  }) as unknown as Stripe.Refund;

const row = (overrides: Record<string, unknown>) => ({
  id: 9,
  transferId: null,
  payoutId: null,
  amount: 6800,
  currency: 'eur',
  ...overrides,
});

describe('handleRefundUpdated', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    findPack.mockResolvedValue(undefined);
    findMeeting.mockResolvedValue(undefined);
    mockReturning.mockResolvedValue([{ id: 9 }]);
  });

  it('keeps a session the expert cancelled cancelled, and alerts to refund the client again', async () => {
    findRows.mockResolvedValue([row({})]);
    await handleRefundUpdated({
      ...refund('failed'),
      amount: 4000,
      currency: 'eur',
      metadata: { source: 'expert_cancellation' },
    } as unknown as Stripe.Refund);

    expect(mockSet).not.toHaveBeenCalled();
    expect(alertAdmin).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'cancellation-refund-failed:re_1' }),
    );
  });

  it('treats a refund of a cancelled meeting as an expert cancellation', async () => {
    findMeeting.mockResolvedValue({ id: 'meeting-1' });
    await handleRefundUpdated({
      ...refund('canceled'),
      amount: 8000,
      currency: 'eur',
      metadata: {},
    } as unknown as Stripe.Refund);
    expect(mockSet).not.toHaveBeenCalled();
    expect(alertAdmin).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'cancellation-refund-canceled:re_1' }),
    );
  });

  it.each([
    ['not released yet', row({}), 'PENDING'],
    ['released (has a transfer)', row({ transferId: 'tr_1' }), 'COMPLETED'],
    ['paid out', row({ transferId: 'tr_1', payoutId: 'po_1' }), 'PAID_OUT'],
  ])('puts a %s session back where it was and alerts', async (_label, refundedRow, status) => {
    findRows.mockResolvedValue([refundedRow]);

    await handleRefundUpdated(refund('failed'));

    expect(mockSet).toHaveBeenCalledWith(
      expect.objectContaining({ stripePaymentStatus: 'succeeded' }),
    );
    expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({ status }));
    expect(alertAdmin).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'refund-failed:re_1',
        details: expect.objectContaining({ paymentTransferId: 9, restoredStatus: status }),
      }),
    );
  });

  it('does nothing for a refund that succeeded', async () => {
    await handleRefundUpdated(refund('succeeded'));
    expect(mockSet).not.toHaveBeenCalled();
    expect(alertAdmin).not.toHaveBeenCalled();
  });
});
