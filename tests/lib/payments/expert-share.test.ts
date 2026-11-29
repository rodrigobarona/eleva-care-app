import {
  ensureExpertShareDelivered,
  reportDiscountOverpayment,
  shareAfterRefunds,
  topUpBeforeRelease,
} from '@/lib/payments/expert-share';
import { redisManager } from '@/lib/redis/manager';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type Stripe from 'stripe';

let setNx: jest.Mock<any>;

type ChargeState = {
  amount?: number;
  transferAmount?: number;
  amountReversed?: number;
  reversed?: boolean;
  fee?: { amount: number; amount_refunded: number } | null;
  refunded?: boolean;
  amountRefunded?: number;
  disputed?: boolean;
  disputeStatus?: string;
  destinationTransfer?: boolean;
};

function chargeFrom(state: ChargeState) {
  const {
    amount = 7000,
    transferAmount = amount,
    amountReversed = 0,
    reversed = false,
    fee = { amount: 1200, amount_refunded: 0 },
    refunded = false,
    amountRefunded = 0,
    disputed = false,
    destinationTransfer = true,
  } = state;
  return {
    id: 'ch_1',
    amount,
    refunded,
    amount_refunded: amountRefunded,
    disputed,
    transfer: destinationTransfer
      ? { id: 'tr_dest', amount: transferAmount, amount_reversed: amountReversed, reversed }
      : null,
    application_fee: fee ? { id: 'fee_1', ...fee } : null,
  };
}

function fakeStripe(state: ChargeState = {}) {
  const createRefund = jest.fn<any>(async () => ({ id: 'fr_1' }));
  // Eleva never sends money of its own: any transfer call is a bug.
  const createTransfer = jest.fn<any>(async () => ({ id: 'tr_unexpected' }));
  const retrieveCharge = jest.fn<any>(async () => chargeFrom(state));
  const stripe = {
    charges: { retrieve: retrieveCharge },
    applicationFees: { createRefund },
    disputes: {
      list: jest.fn(async () => ({ data: [{ status: state.disputeStatus ?? 'needs_response' }] })),
    },
    transfers: { create: createTransfer },
  } as unknown as Stripe;
  return { stripe, createRefund, createTransfer, retrieveCharge };
}

const input = { paymentTransferId: 126, chargeId: 'ch_1', targetAmount: 6800 };

beforeEach(() => {
  jest.restoreAllMocks();
  setNx = jest
    .spyOn(redisManager, 'setNxStrict')
    .mockResolvedValue(true) as unknown as jest.Mock<any>;
  jest.spyOn(redisManager, 'setNx').mockResolvedValue(true);
});

describe('ensureExpertShareDelivered', () => {
  it('refunds part of the fee when a €10 code left the expert at €58 instead of €68', async () => {
    const { stripe, createRefund, createTransfer } = fakeStripe();

    const result = await ensureExpertShareDelivered(stripe, input);

    expect(createRefund).toHaveBeenCalledWith('fee_1', expect.objectContaining({ amount: 1000 }), {
      idempotencyKey: expect.stringMatching(
        /^discount-fee-refund:126:0:1000:\d{4}-\d{2}-\d{2}T\d{2}$/,
      ),
    });
    expect(createTransfer).not.toHaveBeenCalled();
    expect(result).toEqual({
      status: 'topped_up',
      deliveredAmount: 6800,
      targetAmount: 6800,
      keptGrossAmount: 7000,
      feeRefundAmount: 1000,
    });
  });

  it("gives back at most Eleva's fee: a 90% test code leaves the expert with what was paid", async () => {
    // €70 session, 90% code: €7 charged, €10.50 fee → expert at −€3.50.
    // Eleva gives back its whole fee (expert €7, Eleva €0) and adds nothing.
    const { stripe, createRefund, createTransfer } = fakeStripe({
      amount: 700,
      fee: { amount: 1050, amount_refunded: 0 },
    });

    const result = await ensureExpertShareDelivered(stripe, { ...input, targetAmount: 5950 });

    expect(createRefund).toHaveBeenCalledWith(
      'fee_1',
      expect.objectContaining({ amount: 1050 }),
      expect.anything(),
    );
    expect(createTransfer).not.toHaveBeenCalled();
    expect(result).toEqual({
      status: 'topped_up',
      deliveredAmount: 700,
      targetAmount: 700,
      keptGrossAmount: 700,
      feeRefundAmount: 1050,
    });
  });

  it('does nothing when the expert already has their share (no discount, or a rerun)', async () => {
    const noDiscount = fakeStripe({ amount: 8000 });
    expect(await ensureExpertShareDelivered(noDiscount.stripe, input)).toEqual({
      status: 'complete',
      deliveredAmount: 6800,
      targetAmount: 6800,
      keptGrossAmount: 8000,
    });

    const afterFeeRefund = fakeStripe({
      amount: 700,
      fee: { amount: 1050, amount_refunded: 1050 },
    });
    const rerun = await ensureExpertShareDelivered(afterFeeRefund.stripe, {
      ...input,
      targetAmount: 5950,
    });
    expect(rerun).toMatchObject({ status: 'complete', deliveredAmount: 700, targetAmount: 700 });
    expect(afterFeeRefund.createRefund).not.toHaveBeenCalled();
  });

  it('never tops up a fully refunded, reversed or open-dispute charge', async () => {
    for (const [state, status] of [
      [{ refunded: true, amountRefunded: 7000 }, 'skipped'],
      [{ amountReversed: 7000, reversed: true }, 'skipped'],
      [{ disputed: true, disputeStatus: 'under_review' }, 'disputed'],
    ] as const) {
      const { stripe, createRefund, createTransfer } = fakeStripe(state);
      expect((await ensureExpertShareDelivered(stripe, input)).status).toBe(status);
      expect(createRefund).not.toHaveBeenCalled();
      expect(createTransfer).not.toHaveBeenCalled();
    }
  });

  it('releases after a won dispute and stops after a lost one', async () => {
    const won = fakeStripe({ disputed: true, disputeStatus: 'won' });
    expect((await ensureExpertShareDelivered(won.stripe, input)).status).toBe('topped_up');

    const lost = fakeStripe({ disputed: true, disputeStatus: 'lost' });
    expect(await ensureExpertShareDelivered(lost.stripe, input)).toMatchObject({
      status: 'skipped',
      reason: 'dispute lost',
    });
    expect(lost.createRefund).not.toHaveBeenCalled();
  });

  it('tops up in proportion after a partial refund', async () => {
    // €70 paid, €7 goodwill refund (10%): share 90% of €68 = €61.20.
    // Stripe reversed 10% of the transfer and refunded 10% of the fee.
    const { stripe, createRefund } = fakeStripe({
      amountRefunded: 700,
      amountReversed: 700,
      fee: { amount: 1200, amount_refunded: 120 },
    });
    // delivered = 7000 − 700 − 1080 = 5220 → shortfall 6120 − 5220 = 900
    const result = await ensureExpertShareDelivered(stripe, input);
    expect(createRefund).toHaveBeenCalledWith(
      'fee_1',
      expect.objectContaining({ amount: 900 }),
      expect.anything(),
    );
    expect(result).toMatchObject({
      status: 'topped_up',
      targetAmount: 6120,
      keptGrossAmount: 6300,
    });
  });

  it('flags an overpayment if the charge is refunded during the fee refund', async () => {
    const { stripe, createRefund, retrieveCharge } = fakeStripe();
    retrieveCharge
      .mockResolvedValueOnce(chargeFrom({})) // first read
      .mockResolvedValueOnce({ ...chargeFrom({}), amount_refunded: 3500 }) // re-check
      .mockResolvedValueOnce(
        chargeFrom({
          amountRefunded: 3500,
          amountReversed: 3500,
          fee: { amount: 1200, amount_refunded: 1200 },
        }),
      ); // take-back read
    jest.spyOn(console, 'error').mockImplementation(() => {});

    const result = await ensureExpertShareDelivered(stripe, input);

    expect(createRefund).toHaveBeenCalled();
    expect(retrieveCharge).toHaveBeenCalledTimes(3);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('MANUAL RECOVERY'));
    expect(result).toMatchObject({ status: 'skipped', reason: 'charge refunded during top-up' });
  });

  it('leaves non-destination charges to the transfer job', async () => {
    const { stripe, createRefund } = fakeStripe({ destinationTransfer: false });
    expect(await ensureExpertShareDelivered(stripe, input)).toMatchObject({
      status: 'skipped',
      reason: 'no destination transfer',
    });
    expect(createRefund).not.toHaveBeenCalled();
  });
});

describe('topUpBeforeRelease', () => {
  const transfer = {
    id: 126,
    expertConnectAccountId: 'acct_expert',
    amount: 6800,
    currency: 'eur',
  };
  const discountedPayment = {
    amount_received: 7000,
    metadata: { payment: JSON.stringify({ amount: '8000', fee: '1200', expert: '6800' }) },
  };

  it('makes no Stripe calls when the charge was not discounted', async () => {
    const { stripe, retrieveCharge } = fakeStripe({ amount: 8000 });
    const fullPrice = { ...discountedPayment, amount_received: 8000 };
    expect(await topUpBeforeRelease(stripe, transfer, fullPrice, 'ch_1')).toEqual({
      targetAmount: 6800,
      keptGrossAmount: 8000,
    });
    expect(retrieveCharge).not.toHaveBeenCalled();
    expect(setNx).not.toHaveBeenCalled();
  });

  it('tops up and releases at 85% of list', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const { stripe, createRefund } = fakeStripe();
    expect(await topUpBeforeRelease(stripe, transfer, discountedPayment, 'ch_1')).toEqual({
      targetAmount: 6800,
      keptGrossAmount: 7000,
    });
    expect(createRefund).toHaveBeenCalled();
  });

  it('raises a row saved before Eleva funded discounts to the full share', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const { stripe, createRefund } = fakeStripe();
    const oldRow = { ...transfer, amount: 5950 }; // old rule: 85% of the €70 paid
    expect(await topUpBeforeRelease(stripe, oldRow, discountedPayment, 'ch_1')).toMatchObject({
      targetAmount: 6800,
    });
    expect(createRefund).toHaveBeenCalledWith(
      'fee_1',
      expect.objectContaining({ amount: 1000 }),
      expect.anything(),
    );
  });

  it('holds when another job is topping up the same row', async () => {
    setNx.mockResolvedValue(false);
    const { stripe, retrieveCharge } = fakeStripe();
    expect(await topUpBeforeRelease(stripe, transfer, discountedPayment, 'ch_1')).toEqual({
      holdReason: 'discount top-up already running in another job',
    });
    expect(retrieveCharge).not.toHaveBeenCalled();
  });

  it('holds (instead of failing) when Eleva lacks balance, and on an open dispute', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const lowBalance = fakeStripe();
    lowBalance.createRefund.mockRejectedValueOnce(
      Object.assign(new Error('Insufficient funds'), { code: 'balance_insufficient' }),
    );
    expect(
      await topUpBeforeRelease(lowBalance.stripe, transfer, discountedPayment, 'ch_1'),
    ).toEqual({ holdReason: 'discount top-up pending: Insufficient funds' });

    const disputed = fakeStripe({ disputed: true });
    expect(await topUpBeforeRelease(disputed.stripe, transfer, discountedPayment, 'ch_1')).toEqual({
      holdReason: 'charge disputed',
    });
  });

  it('holds without a lock, for separate charges and after a lost dispute', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    setNx.mockRejectedValueOnce(new Error('redis down'));
    const noLock = fakeStripe();
    expect(await topUpBeforeRelease(noLock.stripe, transfer, discountedPayment, 'ch_1')).toEqual({
      holdReason: 'discount top-up lock unavailable',
    });
    expect(noLock.retrieveCharge).not.toHaveBeenCalled();

    const separate = fakeStripe({ destinationTransfer: false });
    expect(await topUpBeforeRelease(separate.stripe, transfer, discountedPayment, 'ch_1')).toEqual({
      holdReason: 'discounted separate-charge booking: needs an admin',
    });

    const lost = fakeStripe({ disputed: true, disputeStatus: 'lost' });
    expect(await topUpBeforeRelease(lost.stripe, transfer, discountedPayment, 'ch_1')).toEqual({
      holdReason: 'dispute lost: needs an admin',
    });
  });

  it('lets permanent errors reach the normal retry/fail path', async () => {
    const { stripe, createRefund } = fakeStripe();
    createRefund.mockRejectedValueOnce(
      Object.assign(new Error('No such application fee'), { type: 'StripeInvalidRequestError' }),
    );
    await expect(topUpBeforeRelease(stripe, transfer, discountedPayment, 'ch_1')).rejects.toThrow(
      'No such application fee',
    );
  });
});

describe('reportDiscountOverpayment', () => {
  const args = { paymentTransferId: 126, chargeId: 'ch_1', fullShare: 6800 };

  it('logs the excess for manual recovery after a partial refund', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    // €10 code: €10 of the fee refunded at release (expert €68). A 50% refund
    // reversed €35 → expert holds €35, owes 50% of €68 = €34 → €1 over.
    const { stripe, createTransfer } = fakeStripe({
      amountRefunded: 3500,
      amountReversed: 3500,
      fee: { amount: 1200, amount_refunded: 1200 },
    });
    expect(await reportDiscountOverpayment(stripe, args)).toBe(100);
    expect(createTransfer).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('MANUAL RECOVERY'));
  });

  it('does nothing before release or after a full refund', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    const beforeRelease = fakeStripe({ amountRefunded: 700, amountReversed: 700 });
    expect(await reportDiscountOverpayment(beforeRelease.stripe, args)).toBe(0);
    const fullRefund = fakeStripe({ refunded: true, amountRefunded: 7000, amountReversed: 7000 });
    expect(await reportDiscountOverpayment(fullRefund.stripe, args)).toBe(0);
    expect(error).not.toHaveBeenCalled();
  });
});

describe('shareAfterRefunds', () => {
  it('prorates the share and never exceeds what the client still paid', () => {
    expect(shareAfterRefunds(6800, { amount: 7000, amount_refunded: 700 })).toBe(6120);
    expect(shareAfterRefunds(5950, { amount: 700, amount_refunded: 0 })).toBe(700);
    expect(shareAfterRefunds(6800, { amount: 0, amount_refunded: 0 })).toBe(0);
  });
});
