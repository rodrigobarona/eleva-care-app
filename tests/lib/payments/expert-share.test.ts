import {
  discountTopUpGroup,
  ensureExpertShareDelivered,
  reverseDiscountTopUps,
  topUpBeforeRelease,
} from '@/lib/payments/expert-share';
import { describe, expect, it, jest } from '@jest/globals';
import type Stripe from 'stripe';

type ChargeOverrides = {
  amount?: number;
  transferAmount?: number;
  amountReversed?: number;
  fee?: { amount: number; amount_refunded: number } | null;
  refunded?: boolean;
  amountRefunded?: number;
  disputed?: boolean;
  disputeStatus?: string;
  reversed?: boolean;
  destinationTransfer?: boolean;
};

function fakeStripe(
  overrides: ChargeOverrides = {},
  topUps: Array<{ amount: number; amount_reversed: number; destination: string }> = [],
) {
  const {
    amount = 7000,
    transferAmount = amount,
    amountReversed = 0,
    fee = { amount: 1200, amount_refunded: 0 },
    refunded = false,
    amountRefunded = 0,
    disputed = false,
    disputeStatus = 'needs_response',
    reversed = false,
    destinationTransfer = true,
  } = overrides;
  const createRefund = jest.fn(async () => ({ id: 'fr_1' }));
  const createTransfer = jest.fn(async () => ({ id: 'tr_topup' }));
  const listTransfers = jest.fn(async () => ({ data: topUps }));
  const stripe = {
    charges: {
      retrieve: jest.fn(async () => ({
        id: 'ch_1',
        amount,
        refunded,
        amount_refunded: amountRefunded,
        disputed,
        transfer: destinationTransfer
          ? { id: 'tr_dest', amount: transferAmount, amount_reversed: amountReversed, reversed }
          : null,
        application_fee: fee ? { id: 'fee_1', ...fee } : null,
      })),
    },
    applicationFees: { createRefund },
    disputes: { list: jest.fn(async () => ({ data: [{ status: disputeStatus }] })) },
    transfers: { list: listTransfers, create: createTransfer },
  } as unknown as Stripe;
  return { stripe, createRefund, createTransfer, listTransfers };
}

const input = {
  paymentTransferId: 126,
  chargeId: 'ch_1',
  connectAccountId: 'acct_expert',
  targetAmount: 6800,
  currency: 'eur',
};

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
    });

    const afterTopUp = fakeStripe({ amount: 700, fee: { amount: 1050, amount_refunded: 1050 } }, [
      { amount: 5250, amount_reversed: 0, destination: 'acct_expert' },
    ]);
    const rerun = await ensureExpertShareDelivered(afterTopUp.stripe, {
      ...input,
      targetAmount: 5950,
    });
    expect(rerun).toEqual({ status: 'complete', deliveredAmount: 5950, targetAmount: 5950 });
    expect(afterTopUp.createRefund).not.toHaveBeenCalled();
    expect(afterTopUp.createTransfer).not.toHaveBeenCalled();
  });

  it('never tops up a fully refunded, reversed or disputed charge', async () => {
    for (const [overrides, status] of [
      [{ refunded: true, amountRefunded: 7000 }, 'skipped'],
      [{ amountReversed: 7000, reversed: true }, 'skipped'],
      [{ disputed: true }, 'disputed'],
    ] as const) {
      const { stripe, createRefund, createTransfer } = fakeStripe(overrides);
      const result = await ensureExpertShareDelivered(stripe, input);
      expect(result.status).toBe(status);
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

  it('takes the top-up back if the charge is refunded while topping up', async () => {
    const { stripe, createTransfer } = fakeStripe({
      amount: 700,
      fee: { amount: 1050, amount_refunded: 0 },
    });
    const retrieve = stripe.charges.retrieve as unknown as jest.Mock<any>;
    const first = await retrieve();
    retrieve.mockReset();
    retrieve
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce({ ...first, refunded: true, amount_refunded: 700 });
    const createReversal = jest.fn(async () => ({}));
    Object.assign(stripe.transfers, {
      createReversal,
      list: jest
        .fn<any>()
        .mockResolvedValueOnce({ data: [] })
        .mockResolvedValueOnce({
          data: [{ id: 'tr_topup', amount: 5250, amount_reversed: 0, destination: 'acct_expert' }],
        }),
    });

    const result = await ensureExpertShareDelivered(stripe, { ...input, targetAmount: 5950 });

    expect(createTransfer).toHaveBeenCalled();
    expect(createReversal).toHaveBeenCalledWith(
      'tr_topup',
      expect.objectContaining({ amount: 5250 }),
      expect.anything(),
    );
    expect(result).toMatchObject({ status: 'skipped', reason: 'charge refunded during top-up' });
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
    expect(result).toMatchObject({ status: 'topped_up', deliveredAmount: 6120 });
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
    const { stripe } = fakeStripe({ amount: 8000 });
    const fullPrice = { ...discountedPayment, amount_received: 8000 };
    expect(await topUpBeforeRelease(stripe, transfer, fullPrice, 'ch_1')).toEqual({
      targetAmount: 6800,
    });
    expect(stripe.charges.retrieve).not.toHaveBeenCalled();
  });

  it('tops up and releases at 85% of list', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const { stripe, createRefund } = fakeStripe();
    expect(await topUpBeforeRelease(stripe, transfer, discountedPayment, 'ch_1')).toEqual({
      targetAmount: 6800,
    });
    expect(createRefund).toHaveBeenCalled();
  });

  it('raises a row saved before Eleva funded discounts to the full share', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const { stripe, createRefund } = fakeStripe();
    const oldRow = { ...transfer, amount: 5950 }; // old rule: 85% of the €70 paid
    expect(await topUpBeforeRelease(stripe, oldRow, discountedPayment, 'ch_1')).toEqual({
      targetAmount: 6800,
    });
    expect(createRefund).toHaveBeenCalledWith(
      'fee_1',
      expect.objectContaining({ amount: 1000 }),
      expect.anything(),
    );
  });

  it('holds (instead of failing) when Eleva lacks balance, and on a dispute', async () => {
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

describe('reverseDiscountTopUps', () => {
  it('takes back what is left of each top-up, once', async () => {
    const createReversal = jest.fn(async () => ({}));
    const stripe = {
      transfers: {
        list: jest.fn(async () => ({
          data: [
            { id: 'tr_a', amount: 5250, amount_reversed: 0, destination: 'acct_expert' },
            { id: 'tr_b', amount: 100, amount_reversed: 100, destination: 'acct_expert' },
          ],
        })),
        createReversal,
      },
    } as unknown as Stripe;

    expect(await reverseDiscountTopUps(stripe, 126)).toBe(5250);
    expect(createReversal).toHaveBeenCalledTimes(1);
    expect(createReversal).toHaveBeenCalledWith('tr_a', expect.objectContaining({ amount: 5250 }), {
      idempotencyKey: 'discount-top-up-reversal:tr_a:0:5250',
    });
  });

  it('reverses in proportion to a partial refund, and logs rejected reversals', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const createReversal = jest
      .fn<any>()
      .mockRejectedValueOnce(
        Object.assign(new Error('Insufficient funds'), { type: 'StripeInvalidRequestError' }),
      );
    const stripe = {
      transfers: {
        list: jest.fn(async () => ({
          data: [{ id: 'tr_a', amount: 800, amount_reversed: 0, destination: 'acct_expert' }],
        })),
        createReversal,
      },
    } as unknown as Stripe;

    // Half the charge refunded → €4 of the €8 top-up should come back; the
    // reversal is rejected for good → logged, not thrown.
    await expect(reverseDiscountTopUps(stripe, 126, 0.5)).resolves.toBe(0);
    expect(createReversal).toHaveBeenCalledWith(
      'tr_a',
      expect.objectContaining({ amount: 400 }),
      expect.anything(),
    );
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('MANUAL RECOVERY'),
      expect.anything(),
    );
  });
});
