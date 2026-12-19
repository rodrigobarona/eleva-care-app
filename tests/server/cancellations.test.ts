import { MeetingTable, PackPurchaseTable, PaymentTransferTable } from '@/drizzle/schema';
import { triggerWorkflow } from '@/lib/integrations/email';
import { alertAdmin } from '@/lib/monitoring/admin-alert';
import { listHeldPacks } from '@/lib/payments/pack-hold';
import { syncRefundedAmounts } from '@/lib/payments/refund-sync';
import { recordReleasedShare } from '@/lib/payments/release-share';
import { cancelPack, cancelSession } from '@/server/cancellations';

jest.mock('@/lib/integrations/stripe', () => ({
  stripe: {
    paymentIntents: { retrieve: jest.fn(), cancel: jest.fn() },
    refunds: { create: jest.fn(), list: jest.fn() },
    balance: { retrieve: jest.fn() },
    promotionCodes: { update: jest.fn() },
  },
}));
jest.mock('@/drizzle/db', () => {
  const updates: Array<{ table: unknown; values: Record<string, unknown> }> = [];
  const selectResults: unknown[][] = [];
  const thenable = (rows: () => unknown[]) => {
    const chain: Record<string, unknown> = {};
    for (const method of ['from', 'innerJoin', 'where', 'limit', 'groupBy']) {
      chain[method] = () => chain;
    }
    chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(rows()).then(resolve, reject);
    return chain;
  };
  return {
    __updates: updates,
    __selectResults: selectResults,
    db: {
      query: {
        MeetingTable: { findFirst: jest.fn(), findMany: jest.fn() },
        EventTable: { findFirst: jest.fn() },
        UserTable: { findFirst: jest.fn() },
        PackPurchaseTable: { findFirst: jest.fn() },
        PaymentTransferTable: { findFirst: jest.fn() },
      },
      select: () => thenable(() => selectResults.shift() ?? []),
      update: (table: unknown) => ({
        set: (values: Record<string, unknown>) => {
          updates.push({ table, values });
          return {
            where: () => {
              const result = thenable(() => []);
              result.returning = () => Promise.resolve([{ id: 'x' }]);
              return result;
            },
          };
        },
      }),
    },
  };
});
jest.mock('@/lib/payments/refund-sync', () => ({ syncRefundedAmounts: jest.fn() }));
jest.mock('@/lib/payments/pack-hold', () => ({ listHeldPacks: jest.fn(async () => []) }));
jest.mock('@/lib/payments/release-share', () => ({ recordReleasedShare: jest.fn() }));
jest.mock('@/lib/redis/manager', () => ({
  redisManager: { setNxStrict: jest.fn(async () => true), del: jest.fn(async () => undefined) },
}));
jest.mock('@/server/googleCalendar', () => {
  const cancelMeetingEvent = jest.fn(async () => 'deleted');
  return {
    __esModule: true,
    __cancelMeetingEvent: cancelMeetingEvent,
    default: { getInstance: () => ({ cancelMeetingEvent }) },
  };
});
jest.mock('@/lib/integrations/email', () => ({ triggerWorkflow: jest.fn(async () => true) }));
jest.mock('@/lib/monitoring/admin-alert', () => ({ alertAdmin: jest.fn() }));
jest.mock('@/lib/utils/server/audit', () => ({ logAuditEvent: jest.fn() }));
jest.mock('@/lib/i18n/expert-locale', () => ({ getExpertLocale: jest.fn(async () => 'pt') }));
jest.mock('@/server/earnings', () => ({ getExpertTimezone: jest.fn(async () => 'Europe/Lisbon') }));
jest.mock('@/server/localized-content', () => ({
  localizeEventName: jest.fn(async (event: { name: string }) => event.name),
  getLocalizedPack: jest.fn(async () => ({ packName: '5 sessões', eventName: 'Avaliação' })),
}));
jest.mock('next/headers', () => ({ headers: async () => new Map() }));
jest.mock('next/server', () => {
  const callbacks: Array<() => Promise<void>> = [];
  return {
    __afterCallbacks: callbacks,
    after: (callback: () => Promise<void>) => callbacks.push(callback),
  };
});

const mockStripe = jest.requireMock('@/lib/integrations/stripe').stripe;
const dbMock = jest.requireMock('@/drizzle/db');
const mockQuery = dbMock.db.query;
const updates: Array<{ table: unknown; values: Record<string, unknown> }> = dbMock.__updates;
const selectResults: unknown[][] = dbMock.__selectResults;
const mockCancelEvent: jest.Mock = jest.requireMock('@/server/googleCalendar').__cancelMeetingEvent;
const afterCallbacks: Array<() => Promise<void>> = jest.requireMock('next/server').__afterCallbacks;

const EXPERT = 'user_expert';
const future = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000);

const meeting = (overrides: Record<string, unknown> = {}) => ({
  id: '0d7e3b9e-6a43-4a0b-9d8d-1a2b3c4d5e6f',
  eventId: 'event-1',
  clerkUserId: EXPERT,
  guestEmail: 'ana@example.com',
  guestName: 'Ana Silva',
  locale: 'pt',
  startTime: future,
  endTime: new Date(future.getTime() + 45 * 60 * 1000),
  timezone: 'Europe/Lisbon',
  meetingUrl: 'https://meet.google.com/abc',
  stripePaymentIntentId: 'pi_session',
  stripeSessionId: 'cs_session',
  stripePaymentStatus: 'succeeded',
  stripeAmount: 8000,
  googleCalendarEventId: 'gcal_1',
  packPurchaseId: null,
  cancelledAt: null,
  refundedAmount: 0,
  ...overrides,
});

const paymentIntent = (overrides: Record<string, unknown> = {}) => ({
  id: 'pi_session',
  application_fee_amount: 1200,
  amount_received: 8000,
  metadata: { payment: JSON.stringify({ amount: '8000', expert: '6800' }) },
  latest_charge: {
    id: 'ch_1',
    amount: 8000,
    amount_refunded: 0,
    currency: 'eur',
    disputed: false,
    payment_method_details: { type: 'card' },
  },
  ...overrides,
});

const updatesOf = (table: unknown) => updates.filter((u) => u.table === table).map((u) => u.values);

beforeEach(() => {
  jest.clearAllMocks();
  updates.length = 0;
  selectResults.length = 0;
  afterCallbacks.length = 0;
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockQuery.EventTable.findFirst.mockResolvedValue({
    id: 'event-1',
    name: 'Avaliação',
    translations: {},
    clerkUserId: EXPERT,
    currency: 'eur',
  });
  mockQuery.UserTable.findFirst.mockResolvedValue({
    clerkUserId: EXPERT,
    firstName: 'Madalena',
    lastName: 'Coelho',
    email: 'expert@example.com',
    stripeConnectAccountId: 'acct_1',
  });
  mockQuery.PaymentTransferTable.findFirst.mockResolvedValue({
    id: 7,
    amount: 6800,
    status: 'PENDING',
    paymentIntentId: 'pi_session',
  });
  mockStripe.paymentIntents.retrieve.mockResolvedValue(paymentIntent());
  mockStripe.balance.retrieve.mockResolvedValue({
    available: [{ amount: 0, currency: 'eur' }],
    pending: [{ amount: 6800, currency: 'eur' }],
  });
  mockStripe.refunds.create.mockResolvedValue({ id: 're_1', amount: 8000 });
  mockStripe.refunds.list.mockResolvedValue({ data: [] });
});

describe('cancelSession', () => {
  it("refuses another expert's session", async () => {
    mockQuery.MeetingTable.findFirst.mockResolvedValue(undefined);
    await expect(
      cancelSession(EXPERT, {
        meetingId: meeting().id,
        reason: 'client_requested',
        refundMode: 'none',
      }),
    ).resolves.toEqual({ ok: false, code: 'NOT_FOUND' });
    expect(mockStripe.refunds.create).not.toHaveBeenCalled();
  });

  it('requires a full refund when the expert cannot do the session', async () => {
    mockQuery.MeetingTable.findFirst.mockResolvedValue(meeting());
    await expect(
      cancelSession(EXPERT, {
        meetingId: meeting().id,
        reason: 'expert_unavailable',
        refundMode: 'partial',
        refundAmount: 1000,
      }),
    ).resolves.toEqual({ ok: false, code: 'FULL_REFUND_REQUIRED' });
    expect(mockStripe.refunds.create).not.toHaveBeenCalled();
  });

  it('refuses a session that has already started', async () => {
    mockQuery.MeetingTable.findFirst.mockResolvedValue(
      meeting({ startTime: new Date(Date.now() - 60_000) }),
    );
    await expect(
      cancelSession(EXPERT, { meetingId: meeting().id, reason: 'other', refundMode: 'none' }),
    ).resolves.toEqual({ ok: false, code: 'SESSION_STARTED' });
  });

  it('refunds everything, cancels, frees the payout row, removes the invite and emails both', async () => {
    mockQuery.MeetingTable.findFirst.mockResolvedValue(meeting());
    (syncRefundedAmounts as jest.Mock).mockResolvedValue(8000);

    const result = await cancelSession(EXPERT, {
      meetingId: meeting().id,
      reason: 'expert_unavailable',
      refundMode: 'full',
      note: 'Sorry, I am unwell',
    });

    expect(result).toEqual({
      ok: true,
      refundedAmount: 8000,
      currency: 'eur',
      calendarRemoved: true,
      fromFutureEarnings: false,
    });
    expect(mockStripe.refunds.create).toHaveBeenCalledWith(
      expect.objectContaining({
        payment_intent: 'pi_session',
        amount: 8000,
        reverse_transfer: true,
        refund_application_fee: true,
        metadata: expect.objectContaining({
          source: 'expert_cancellation',
          cancellation_reason: 'expert_unavailable',
          refund_percentage: '100',
        }),
      }),
      { idempotencyKey: `expert-cancel:meeting:${meeting().id}:8000` },
    );
    expect(updatesOf(MeetingTable)).toContainEqual(
      expect.objectContaining({
        cancellationReason: 'expert_unavailable',
        cancelledBy: EXPERT,
        refundedAmount: 8000,
        stripeRefundId: 're_1',
        stripePaymentStatus: 'refunded',
      }),
    );
    expect(updatesOf(PaymentTransferTable)).toContainEqual(
      expect.objectContaining({ status: 'REFUNDED' }),
    );
    expect(mockCancelEvent).toHaveBeenCalled();

    for (const callback of afterCallbacks) await callback();
    const emails = (triggerWorkflow as jest.Mock).mock.calls.map(([call]) => call);
    expect(emails.map((email) => email.payload.recipient)).toEqual(['client', 'expert']);
    expect(emails[0]).toMatchObject({
      workflowId: 'appointment-cancelled',
      to: { email: 'ana@example.com' },
      payload: { refundMethod: 'card', refundPercentage: 100, note: 'Sorry, I am unwell' },
    });
    expect(emails[1].payload.expertGivesBack).toBeTruthy();
  });

  it('prorates the payout row on a partial refund and keeps the payment status', async () => {
    mockQuery.MeetingTable.findFirst.mockResolvedValue(meeting());
    (syncRefundedAmounts as jest.Mock).mockResolvedValue(4000);

    await cancelSession(EXPERT, {
      meetingId: meeting().id,
      reason: 'late_cancellation',
      refundMode: 'partial',
      refundAmount: 4000,
    });

    expect(recordReleasedShare).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }), {
      targetAmount: 3400,
      keptGrossAmount: 4000,
    });
    const meetingUpdate = updatesOf(MeetingTable)[0];
    expect(meetingUpdate).not.toHaveProperty('stripePaymentStatus');
    expect(meetingUpdate).toMatchObject({ refundedAmount: 4000 });
  });

  it('cancels without a refund and leaves the payout to the expert', async () => {
    mockQuery.MeetingTable.findFirst.mockResolvedValue(meeting());
    await cancelSession(EXPERT, {
      meetingId: meeting().id,
      reason: 'late_cancellation',
      refundMode: 'none',
    });
    expect(mockStripe.refunds.create).not.toHaveBeenCalled();
    expect(updatesOf(PaymentTransferTable)).toEqual([]);
    expect(recordReleasedShare).not.toHaveBeenCalled();
    expect(updatesOf(MeetingTable)[0]).toMatchObject({ cancellationReason: 'late_cancellation' });
  });

  it('cancels nothing when Stripe refuses the refund, and tells an admin', async () => {
    mockQuery.MeetingTable.findFirst.mockResolvedValue(meeting());
    mockStripe.refunds.create.mockRejectedValue(
      Object.assign(new Error('Insufficient funds'), {
        type: 'StripeInvalidRequestError',
        code: 'balance_insufficient',
      }),
    );
    await expect(
      cancelSession(EXPERT, {
        meetingId: meeting().id,
        reason: 'expert_unavailable',
        refundMode: 'full',
      }),
    ).resolves.toEqual({ ok: false, code: 'REFUND_REJECTED' });
    expect(updates).toEqual([]);
    expect(alertAdmin).toHaveBeenCalled();
    expect(mockCancelEvent).not.toHaveBeenCalled();
  });

  it('finishes an earlier attempt with its refund instead of refunding again', async () => {
    mockQuery.MeetingTable.findFirst.mockResolvedValue(meeting());
    // The first click refunded €40, then the database write failed.
    mockStripe.paymentIntents.retrieve.mockResolvedValue(
      paymentIntent({
        latest_charge: {
          id: 'ch_1',
          amount: 8000,
          amount_refunded: 4000,
          currency: 'eur',
          disputed: false,
          payment_method_details: { type: 'card' },
        },
      }),
    );
    mockStripe.refunds.list.mockResolvedValue({
      data: [
        {
          id: 're_earlier',
          amount: 4000,
          status: 'succeeded',
          metadata: { source: 'expert_cancellation', meetingId: meeting().id },
        },
      ],
    });
    (syncRefundedAmounts as jest.Mock).mockResolvedValue(4000);

    const result = await cancelSession(EXPERT, {
      meetingId: meeting().id,
      reason: 'late_cancellation',
      refundMode: 'full',
    });

    expect(result).toMatchObject({ ok: true, refundedAmount: 4000 });
    expect(mockStripe.refunds.create).not.toHaveBeenCalled();
    expect(updatesOf(MeetingTable)[0]).toMatchObject({
      stripeRefundId: 're_earlier',
      refundedAmount: 4000,
    });
  });

  it("refunds a pack session's share from the pack payment", async () => {
    mockQuery.MeetingTable.findFirst.mockResolvedValue(
      meeting({
        stripePaymentIntentId: null,
        stripeSessionId: 'cs_zero',
        packPurchaseId: 'pack-1',
      }),
    );
    mockQuery.PackPurchaseTable.findFirst.mockResolvedValue({
      id: 'pack-1',
      maxRedemptions: 5,
      stripePaymentIntentId: 'pi_pack',
      packNameSnapshot: '5 sessions',
      currency: 'eur',
    });
    mockStripe.paymentIntents.retrieve.mockResolvedValue(
      paymentIntent({
        id: 'pi_pack',
        application_fee_amount: 4875,
        latest_charge: {
          id: 'ch_pack',
          amount: 32500,
          amount_refunded: 0,
          currency: 'eur',
          disputed: false,
          payment_method_details: { type: 'card' },
        },
      }),
    );
    (syncRefundedAmounts as jest.Mock).mockResolvedValue(6500);

    await cancelSession(EXPERT, {
      meetingId: meeting().id,
      reason: 'expert_unavailable',
      refundMode: 'full',
    });

    expect(mockStripe.refunds.create).toHaveBeenCalledWith(
      expect.objectContaining({
        payment_intent: 'pi_pack',
        amount: 6500,
        metadata: expect.objectContaining({ packPurchaseId: 'pack-1' }),
      }),
      expect.anything(),
    );
    expect(updatesOf(MeetingTable)[0]).toMatchObject({ refundedAmount: 6500 });
    expect(updatesOf(MeetingTable)[0]).not.toHaveProperty('stripePaymentStatus');
  });

  it("takes a pack session's refund from that pack's held money, not future earnings", async () => {
    mockQuery.MeetingTable.findFirst.mockResolvedValue(
      meeting({
        stripePaymentIntentId: null,
        stripeSessionId: 'cs_zero',
        packPurchaseId: 'pack-1',
      }),
    );
    mockQuery.PackPurchaseTable.findFirst.mockResolvedValue({
      id: 'pack-1',
      maxRedemptions: 5,
      stripePaymentIntentId: 'pi_pack',
      packNameSnapshot: '5 sessions',
      currency: 'eur',
    });
    mockStripe.paymentIntents.retrieve.mockResolvedValue(
      paymentIntent({
        id: 'pi_pack',
        application_fee_amount: 4875,
        latest_charge: {
          id: 'ch_pack',
          amount: 32500,
          amount_refunded: 0,
          currency: 'eur',
          disputed: false,
          payment_method_details: { type: 'card' },
        },
      }),
    );
    (syncRefundedAmounts as jest.Mock).mockResolvedValue(6500);
    // The only money in the balance is this pack's, still on hold.
    mockStripe.balance.retrieve.mockResolvedValue({
      available: [{ amount: 27625, currency: 'eur' }],
      pending: [{ amount: 0, currency: 'eur' }],
    });
    (listHeldPacks as jest.Mock).mockResolvedValueOnce([
      {
        id: 'pack-1',
        paymentIntentId: 'pi_pack',
        currency: 'eur',
        grossAmount: 32500,
        netAmount: 27625,
        refundedAmount: 0,
      },
    ]);

    const result = await cancelSession(EXPERT, {
      meetingId: meeting().id,
      reason: 'expert_unavailable',
      refundMode: 'full',
    });

    expect(result).toMatchObject({ ok: true, refundedAmount: 6500, fromFutureEarnings: false });
  });
});

describe('cancelPack', () => {
  const pack = {
    id: '4c6f1e2a-9b8d-4e3f-a1b2-c3d4e5f60718',
    packId: 'pack-def',
    status: 'active',
    buyerEmail: 'raquel@example.com',
    buyerName: 'Raquel',
    locale: 'pt',
    maxRedemptions: 5,
    redemptionsUsed: 1,
    refundedAmount: 0,
    stripePaymentIntentId: 'pi_pack',
    stripePromotionCodeId: 'promo_1',
    stripeCustomerId: 'cus_1',
    stripeSessionId: 'cs_pack',
    packNameSnapshot: '5 session Pelvic Health Assessment',
    currency: 'eur',
  };

  beforeEach(() => {
    mockStripe.paymentIntents.retrieve.mockResolvedValue(
      paymentIntent({
        id: 'pi_pack',
        application_fee_amount: 4875,
        latest_charge: {
          id: 'ch_pack',
          amount: 32500,
          amount_refunded: 0,
          currency: 'eur',
          disputed: false,
          payment_method_details: { type: 'link' },
        },
      }),
    );
    mockQuery.MeetingTable.findMany.mockResolvedValue([]);
    mockQuery.PackPurchaseTable.findFirst.mockResolvedValue({ status: 'active' });
  });

  it('switches the code off, refunds the unused sessions and cancels the pack', async () => {
    // loadPackContext (twice), then freeBalanceFor (no unpaid sessions)
    selectResults.push([{ pack, packName: 'Pack' }], [{ pack, packName: 'Pack' }], []);
    mockStripe.balance.retrieve.mockResolvedValue({
      available: [{ amount: 0, currency: 'eur' }],
      pending: [{ amount: 27625, currency: 'eur' }],
    });

    const result = await cancelPack(EXPERT, {
      packPurchaseId: pack.id,
      reason: 'client_requested',
      refundMode: 'unused',
      cancelUpcomingSessions: true,
    });

    expect(result).toMatchObject({ ok: true, refundedAmount: 26000, fromFutureEarnings: false });
    const promoOrder = mockStripe.promotionCodes.update.mock.invocationCallOrder[0];
    const refundOrder = mockStripe.refunds.create.mock.invocationCallOrder[0];
    expect(mockStripe.promotionCodes.update).toHaveBeenCalledWith('promo_1', { active: false });
    expect(promoOrder).toBeLessThan(refundOrder);
    expect(mockStripe.refunds.create).toHaveBeenCalledWith(
      expect.objectContaining({ payment_intent: 'pi_pack', amount: 26000 }),
      { idempotencyKey: `expert-cancel:pack:${pack.id}:26000` },
    );
    expect(updatesOf(PackPurchaseTable)).toContainEqual(
      expect.objectContaining({ status: 'cancelled', cancellationReason: 'client_requested' }),
    );
  });

  it('warns when the refund takes money already paid out to the bank', async () => {
    selectResults.push([{ pack, packName: 'Pack' }], [{ pack, packName: 'Pack' }], []);
    mockStripe.balance.retrieve.mockResolvedValue({
      available: [{ amount: 0, currency: 'eur' }],
      pending: [{ amount: 0, currency: 'eur' }],
    });
    const result = await cancelPack(EXPERT, {
      packPurchaseId: pack.id,
      reason: 'client_requested',
      refundMode: 'full',
      cancelUpcomingSessions: true,
    });
    expect(result).toMatchObject({ ok: true, refundedAmount: 32500, fromFutureEarnings: true });
    for (const callback of afterCallbacks) await callback();
    const expertEmail = (triggerWorkflow as jest.Mock).mock.calls
      .map(([call]) => call)
      .find((call) => call.payload.recipient === 'expert');
    expect(expertEmail.payload.fromFutureEarnings).toBe(true);
  });

  it('switches the code back on when Stripe refuses the refund', async () => {
    selectResults.push([{ pack, packName: 'Pack' }], [{ pack, packName: 'Pack' }], []);
    mockStripe.refunds.create.mockRejectedValue(
      Object.assign(new Error('nope'), { type: 'StripeInvalidRequestError' }),
    );
    await expect(
      cancelPack(EXPERT, {
        packPurchaseId: pack.id,
        reason: 'expert_unavailable',
        refundMode: 'unused',
        cancelUpcomingSessions: true,
      }),
    ).resolves.toEqual({ ok: false, code: 'REFUND_REJECTED' });
    expect(mockStripe.promotionCodes.update).toHaveBeenLastCalledWith('promo_1', { active: true });
    expect(updatesOf(PackPurchaseTable)).toEqual([]);
  });

  it('gives back the booked sessions it cancels as unused', async () => {
    // 1 of 5 used, and that one is the upcoming session cancelled with the pack.
    mockQuery.MeetingTable.findMany.mockResolvedValue([
      meeting({ id: 'm-upcoming', packPurchaseId: pack.id, stripePaymentIntentId: null }),
    ]);
    selectResults.push([{ pack, packName: 'Pack' }], [{ pack, packName: 'Pack' }], []);
    const result = await cancelPack(EXPERT, {
      packPurchaseId: pack.id,
      reason: 'client_requested',
      refundMode: 'unused',
      cancelUpcomingSessions: true,
    });
    expect(result).toMatchObject({ ok: true, refundedAmount: 32500 });
    expect(updatesOf(MeetingTable)).toContainEqual(
      expect.objectContaining({ cancellationReason: 'client_requested' }),
    );
  });

  it('keeps the booked session used when it still goes ahead', async () => {
    mockQuery.MeetingTable.findMany.mockResolvedValue([
      meeting({ id: 'm-upcoming', packPurchaseId: pack.id, stripePaymentIntentId: null }),
    ]);
    selectResults.push([{ pack, packName: 'Pack' }], [{ pack, packName: 'Pack' }], []);
    const result = await cancelPack(EXPERT, {
      packPurchaseId: pack.id,
      reason: 'client_requested',
      refundMode: 'unused',
      cancelUpcomingSessions: false,
    });
    expect(result).toMatchObject({ ok: true, refundedAmount: 26000 });
    expect(updatesOf(MeetingTable)).toEqual([]);
  });

  it('refunds only the unused sessions when the expert cannot continue', async () => {
    // 1 of 5 used: the client gets the other 4 back, the used one stays paid.
    selectResults.push([{ pack, packName: 'Pack' }], [{ pack, packName: 'Pack' }], []);
    const result = await cancelPack(EXPERT, {
      packPurchaseId: pack.id,
      reason: 'expert_unavailable',
      refundMode: 'unused',
      cancelUpcomingSessions: true,
    });
    expect(result).toMatchObject({ ok: true, refundedAmount: 26000 });
    expect(mockStripe.refunds.create).toHaveBeenCalledWith(
      expect.objectContaining({ payment_intent: 'pi_pack', amount: 26000 }),
      expect.anything(),
    );
  });

  it.each(['full', 'partial', 'none'] as const)(
    'refuses a "%s" refund when the expert cannot continue',
    async (refundMode) => {
      selectResults.push([{ pack, packName: 'Pack' }], [{ pack, packName: 'Pack' }], []);
      await expect(
        cancelPack(EXPERT, {
          packPurchaseId: pack.id,
          reason: 'expert_unavailable',
          refundMode,
          refundAmount: refundMode === 'partial' ? 1000 : undefined,
          cancelUpcomingSessions: true,
        }),
      ).resolves.toEqual({ ok: false, code: 'UNUSED_REFUND_REQUIRED' });
      expect(mockStripe.refunds.create).not.toHaveBeenCalled();
      expect(updatesOf(PackPurchaseTable)).toEqual([]);
    },
  );

  it('refunds nothing when the expert cannot continue but every session was used', async () => {
    const used = { pack: { ...pack, redemptionsUsed: 5 }, packName: 'Pack' };
    selectResults.push([used], [used], []);
    const result = await cancelPack(EXPERT, {
      packPurchaseId: pack.id,
      reason: 'expert_unavailable',
      refundMode: 'unused',
      cancelUpcomingSessions: true,
    });
    expect(result).toMatchObject({ ok: true, refundedAmount: 0 });
    expect(mockStripe.refunds.create).not.toHaveBeenCalled();
    expect(updatesOf(PackPurchaseTable)).toContainEqual(
      expect.objectContaining({ status: 'cancelled', cancellationReason: 'expert_unavailable' }),
    );
  });

  it('cancels a free pack with nothing to refund when the expert cannot continue', async () => {
    const free = { pack: { ...pack, stripePaymentIntentId: null }, packName: 'Pack' };
    selectResults.push([free], [free]);
    const result = await cancelPack(EXPERT, {
      packPurchaseId: pack.id,
      reason: 'expert_unavailable',
      refundMode: 'none',
      cancelUpcomingSessions: true,
    });
    expect(result).toMatchObject({ ok: true, refundedAmount: 0 });
    expect(mockStripe.refunds.create).not.toHaveBeenCalled();
    expect(updatesOf(PackPurchaseTable)).toContainEqual(
      expect.objectContaining({ status: 'cancelled', cancellationReason: 'expert_unavailable' }),
    );
  });

  it('counts a session booked while the dialog was open, once the code is off', async () => {
    // Read before the lock: 1 of 5 used. Read again after the code is off:
    // the client booked a second session meanwhile, cancelled with the pack.
    const booked = { ...pack, redemptionsUsed: 2 };
    selectResults.push([{ pack, packName: 'Pack' }], [{ pack: booked, packName: 'Pack' }], []);
    mockQuery.MeetingTable.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        meeting({ id: 'm-new', packPurchaseId: pack.id, stripePaymentIntentId: null }),
      ]);
    const result = await cancelPack(EXPERT, {
      packPurchaseId: pack.id,
      reason: 'expert_unavailable',
      refundMode: 'unused',
      cancelUpcomingSessions: true,
    });
    // 1 held + the new booking cancelled with the pack: 4 sessions back.
    expect(result).toMatchObject({ ok: true, refundedAmount: 26000 });
    expect(updatesOf(MeetingTable)).toContainEqual(
      expect.objectContaining({ cancellationReason: 'expert_unavailable' }),
    );
  });

  it('switches the code back on when the pack can no longer be cancelled after re-reading it', async () => {
    selectResults.push([{ pack, packName: 'Pack' }], []);
    const result = await cancelPack(EXPERT, {
      packPurchaseId: pack.id,
      reason: 'client_requested',
      refundMode: 'unused',
      cancelUpcomingSessions: true,
    });
    expect(result).toEqual({ ok: false, code: 'NOT_FOUND' });
    expect(mockStripe.promotionCodes.update).toHaveBeenLastCalledWith('promo_1', { active: true });
    expect(mockStripe.refunds.create).not.toHaveBeenCalled();
  });

  it('switches the code back on when re-reading the pack fails before any refund', async () => {
    selectResults.push([{ pack, packName: 'Pack' }], [{ pack, packName: 'Pack' }], []);
    mockQuery.PackPurchaseTable.findFirst.mockRejectedValueOnce(new Error('db down'));
    await expect(
      cancelPack(EXPERT, {
        packPurchaseId: pack.id,
        reason: 'client_requested',
        refundMode: 'unused',
        cancelUpcomingSessions: true,
      }),
    ).rejects.toThrow('db down');
    expect(mockStripe.refunds.create).not.toHaveBeenCalled();
    expect(mockStripe.promotionCodes.update).toHaveBeenLastCalledWith('promo_1', { active: true });
  });

  it('records which booked sessions the refund was priced on', async () => {
    selectResults.push([{ pack, packName: 'Pack' }], [{ pack, packName: 'Pack' }], []);
    await cancelPack(EXPERT, {
      packPurchaseId: pack.id,
      reason: 'client_requested',
      refundMode: 'unused',
      cancelUpcomingSessions: false,
    });
    expect(mockStripe.refunds.create).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ cancel_upcoming: 'false' }),
      }),
      expect.anything(),
    );
  });

  it('finishes an earlier attempt with the booking choice its refund was priced on', async () => {
    // The earlier refund kept the booked session; this retry asks to cancel it.
    mockQuery.MeetingTable.findMany.mockResolvedValue([
      meeting({ id: 'm-upcoming', packPurchaseId: pack.id, stripePaymentIntentId: null }),
    ]);
    mockStripe.refunds.list.mockResolvedValue({
      data: [
        {
          id: 're_earlier',
          amount: 26000,
          status: 'succeeded',
          metadata: {
            source: 'expert_cancellation',
            packPurchaseId: pack.id,
            cancel_upcoming: 'false',
          },
        },
      ],
    });
    selectResults.push([{ pack, packName: 'Pack' }], []);
    const result = await cancelPack(EXPERT, {
      packPurchaseId: pack.id,
      reason: 'client_requested',
      refundMode: 'unused',
      cancelUpcomingSessions: true,
    });
    expect(result).toMatchObject({ ok: true, refundedAmount: 26000 });
    expect(mockStripe.refunds.create).not.toHaveBeenCalled();
    expect(updatesOf(MeetingTable)).toEqual([]);
  });

  it('alerts an admin about a session linked to the pack while it was being cancelled', async () => {
    selectResults.push([{ pack, packName: 'Pack' }], [{ pack, packName: 'Pack' }], []);
    mockQuery.MeetingTable.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        meeting({ id: 'm-late', packPurchaseId: pack.id, stripePaymentIntentId: null }),
      ]);
    const result = await cancelPack(EXPERT, {
      packPurchaseId: pack.id,
      reason: 'client_requested',
      refundMode: 'unused',
      cancelUpcomingSessions: true,
    });
    expect(result).toMatchObject({ ok: true });
    expect(alertAdmin).toHaveBeenCalledWith(
      expect.objectContaining({
        key: `pack-booking-after-cancellation:${pack.id}`,
        details: expect.objectContaining({ meetingIds: ['m-late'] }),
      }),
    );
  });

  it('refuses an already cancelled pack', async () => {
    selectResults.push([{ pack: { ...pack, status: 'cancelled' }, packName: 'Pack' }]);
    await expect(
      cancelPack(EXPERT, {
        packPurchaseId: pack.id,
        reason: 'other',
        refundMode: 'none',
        note: 'x',
        cancelUpcomingSessions: false,
      }),
    ).resolves.toEqual({ ok: false, code: 'ALREADY_CANCELLED' });
  });
});
