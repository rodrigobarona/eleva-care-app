import {
  discountTopUpGroup,
  ensureExpertShareDelivered,
  reverseDiscountTopUps,
  takeBackDiscountOverpayment,
  topUpBeforeRelease,
} from '@/lib/payments/expert-share';
import { redisManager } from '@/lib/redis/manager';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type Stripe from 'stripe';

let setNx: jest.Mock<any>;

type TopUp = {
  id: string;
  amount: number;
  amount_reversed: number;
  destination: string;
  created: number;
};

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

function fakeStripe(state: ChargeState = {}, topUps: TopUp[] = []) {
  const createRefund = jest.fn<any>(async () => ({ id: 'fr_1' }));
  const createTransfer = jest.fn<any>(async () => ({ id: 'tr_topup' }));
  const createReversal = jest.fn<any>(async () => ({}));
  const retrieveCharge = jest.fn<any>(async () => chargeFrom(state));
  const listTransfers = jest.fn<any>(async () => ({ data: topUps }));
  const stripe = {
    charges: { retrieve: retrieveCharge },
    applicationFees: { createRefund },
    disputes: {
      list: jest.fn(async () => ({ data: [{ status: state.disputeStatus ?? 'needs_response' }] })),
    },
    transfers: { list: listTransfers, create: createTransfer, createReversal },
  } as unknown as Stripe;
  return { stripe, createRefund, createTransfer, createReversal, retrieveCharge, listTransfers };
}

const topUp = (amount: number, amountReversed = 0, id = 'tr_topup'): TopUp => ({
  id,
  amount,
  amount_reversed: amountReversed,
  destination: 'acct_expert',
  created: 1,
});

const input = {
  paymentTransferId: 126,
  chargeId: 'ch_1',
  connectAccountId: 'acct_expert',
  targetAmount: 6800,
  currency: 'eur',
};

beforeEach(() => {
  jest.restoreAllMocks();
  setNx = jest
    .spyOn(redisManager, 'setNxStrict')
    .mockResolvedValue(true) as unknown as jest.Mock<any>;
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
      topUpTransferAmount: 0,
      topUpTransferId: null,
    });
  });

  it('refunds the whole fee and tops up the rest when the discount exceeds the fee', async () => {
    // €70 session, 90% code: €7 charged, €10.50 fee → expert at −€3.50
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
    expect(createTransfer).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 5250,
        destination: 'acct_expert',
        transfer_group: discountTopUpGroup(126),
      }),
      { idempotencyKey: expect.stringMatching(/^discount-top-up:126:0:5250:/) },
    );
    expect(result).toMatchObject({ status: 'topped_up', deliveredAmount: 5950 });
  });

  it('does nothing when the expert already has their share (no discount, or a rerun)', async () => {
    const noDiscount = fakeStripe({ amount: 8000 });
    expect(await ensureExpertShareDelivered(noDiscount.stripe, input)).toEqual({
      status: 'complete',
      deliveredAmount: 6800,
      targetAmount: 6800,
      keptGrossAmount: 8000,
    });

    const afterTopUp = fakeStripe({ amount: 700, fee: { amount: 1050, amount_refunded: 1050 } }, [
      topUp(5250),
    ]);
    const rerun = await ensureExpertShareDelivered(afterTopUp.stripe, {
      ...input,
      targetAmount: 5950,
    });
    expect(rerun).toMatchObject({ status: 'complete', deliveredAmount: 5950 });
    expect(afterTopUp.createRefund).not.toHaveBeenCalled();
    expect(afterTopUp.createTransfer).not.toHaveBeenCalled();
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

  it('takes the top-up back if the charge is refunded while topping up', async () => {
    const state = { amount: 700, fee: { amount: 1050, amount_refunded: 0 } };
    const { stripe, createTransfer, createReversal, retrieveCharge, listTransfers } =
      fakeStripe(state);
    retrieveCharge
      .mockResolvedValueOnce(chargeFrom(state)) // first read
      .mockResolvedValueOnce({ ...chargeFrom(state), refunded: true, amount_refunded: 700 }) // re-check
      .mockResolvedValueOnce(
        chargeFrom({
          amount: 700,
          refunded: true,
          amountRefunded: 700,
          amountReversed: 700,
          fee: { amount: 1050, amount_refunded: 1050 },
        }),
      ); // take-back read
    listTransfers
      .mockResolvedValueOnce({ data: [] })
      .mockResolvedValueOnce({ data: [topUp(5250)] });

    const result = await ensureExpertShareDelivered(stripe, { ...input, targetAmount: 5950 });

    expect(createTransfer).toHaveBeenCalled();
    expect(createReversal).toHaveBeenCalledWith(
      'tr_topup',
      expect.objectContaining({ amount: 5250 }),
      expect.anything(),
    );
    expect(result).toMatchObject({ status: 'skipped', reason: 'charge refunded during top-up' });
  });

  it('re-checks for a refund after a fee-only top-up too', async () => {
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

describe('takeBackDiscountOverpayment', () => {
  it('reverses the top-up excess after a partial refund', async () => {
    // €80 list, 25% code: €60 charged, €12 fee all refunded, €8 top-up → €68.
    // 50% refund: Stripe reversed €30 of the transfer → expert holds €38,
    // owes 50% of €68 = €34 → take back €4 of the top-up.
    const { stripe, createReversal } = fakeStripe(
      {
        amount: 6000,
        amountRefunded: 3000,
        amountReversed: 3000,
        fee: { amount: 1200, amount_refunded: 1200 },
      },
      [topUp(800)],
    );

    const reversed = await takeBackDiscountOverpayment(stripe, {
      paymentTransferId: 126,
      chargeId: 'ch_1',
      fullShare: 6800,
    });

    expect(reversed).toBe(400);
    expect(createReversal).toHaveBeenCalledWith(
      'tr_topup',
      expect.objectContaining({ amount: 400 }),
      expect.anything(),
    );
  });

  it('logs what it cannot take back for manual recovery', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    // €10 code: fee refunded €10 at release (no top-up transfer). A 50%
    // refund leaves the expert €1 over their share, beyond any top-up.
    const { stripe, createReversal } = fakeStripe({
      amount: 7000,
      amountRefunded: 3500,
      amountReversed: 3500,
      fee: { amount: 1200, amount_refunded: 1200 },
    });
    expect(
      await takeBackDiscountOverpayment(stripe, {
        paymentTransferId: 126,
        chargeId: 'ch_1',
        fullShare: 6800,
      }),
    ).toBe(0);
    expect(createReversal).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('MANUAL RECOVERY'));
  });

  it('does nothing before release (the expert holds less than their share)', async () => {
    const { stripe, createReversal } = fakeStripe({ amountRefunded: 700, amountReversed: 700 });
    expect(
      await takeBackDiscountOverpayment(stripe, {
        paymentTransferId: 126,
        chargeId: 'ch_1',
        fullShare: 6800,
      }),
    ).toBe(0);
    expect(createReversal).not.toHaveBeenCalled();
  });
});

describe('reverseDiscountTopUps', () => {
  it('takes back what is left of each top-up, once', async () => {
    const { stripe, createReversal } = fakeStripe({}, [
      topUp(5250, 0, 'tr_a'),
      topUp(100, 100, 'tr_b'),
    ]);

    expect(await reverseDiscountTopUps(stripe, 126)).toBe(5250);
    expect(createReversal).toHaveBeenCalledTimes(1);
    expect(createReversal).toHaveBeenCalledWith('tr_a', expect.objectContaining({ amount: 5250 }), {
      idempotencyKey: 'discount-top-up-reversal:tr_a:0:5250',
    });
  });

  it('logs a reversal Stripe rejects for good instead of failing the webhook', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const { stripe, createReversal } = fakeStripe({}, [topUp(800)]);
    createReversal.mockRejectedValueOnce(
      Object.assign(new Error('Insufficient funds'), { type: 'StripeInvalidRequestError' }),
    );

    await expect(reverseDiscountTopUps(stripe, 126)).resolves.toBe(0);
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('MANUAL RECOVERY'),
      expect.anything(),
    );
  });

  it('throws temporary errors so the webhook is retried', async () => {
    const { stripe, createReversal } = fakeStripe({}, [topUp(800)]);
    createReversal.mockRejectedValueOnce(
      Object.assign(new Error('Too many requests'), { type: 'StripeRateLimitError' }),
    );
    await expect(reverseDiscountTopUps(stripe, 126)).rejects.toThrow('Too many requests');
  });
});
