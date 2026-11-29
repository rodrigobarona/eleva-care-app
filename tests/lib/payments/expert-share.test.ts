import {
  discountTopUpGroup,
  ensureExpertShareDelivered,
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
          ? { id: 'tr_dest', amount: transferAmount, amount_reversed: amountReversed }
          : null,
        application_fee: fee ? { id: 'fee_1', ...fee } : null,
      })),
    },
    applicationFees: { createRefund },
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
      idempotencyKey: 'discount-fee-refund:126:0',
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
      { idempotencyKey: 'discount-top-up:126:0' },
    );
    expect(result).toMatchObject({ status: 'topped_up', deliveredAmount: 5950 });
  });

  it('does nothing when the expert already has their share (no discount, or a rerun)', async () => {
    const noDiscount = fakeStripe({ amount: 8000 });
    expect(await ensureExpertShareDelivered(noDiscount.stripe, input)).toEqual({
      status: 'complete',
      deliveredAmount: 6800,
    });

    const afterTopUp = fakeStripe({ amount: 700, fee: { amount: 1050, amount_refunded: 1050 } }, [
      { amount: 5250, amount_reversed: 0, destination: 'acct_expert' },
    ]);
    const rerun = await ensureExpertShareDelivered(afterTopUp.stripe, {
      ...input,
      targetAmount: 5950,
    });
    expect(rerun).toEqual({ status: 'complete', deliveredAmount: 5950 });
    expect(afterTopUp.createRefund).not.toHaveBeenCalled();
    expect(afterTopUp.createTransfer).not.toHaveBeenCalled();
  });

  it('never tops up a refunded, reversed or disputed charge', async () => {
    for (const overrides of [
      { refunded: true, amountRefunded: 7000 },
      { amountRefunded: 1000 },
      { amountReversed: 7000 },
      { disputed: true },
    ]) {
      const { stripe, createRefund, createTransfer } = fakeStripe(overrides);
      const result = await ensureExpertShareDelivered(stripe, input);
      expect(result.status).toBe('skipped');
      expect(createRefund).not.toHaveBeenCalled();
      expect(createTransfer).not.toHaveBeenCalled();
    }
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

  it('lets the release continue once the expert has their share', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const { stripe } = fakeStripe();
    expect(await topUpBeforeRelease(stripe, transfer, 'ch_1')).toBeNull();
  });

  it('holds the release (instead of failing it) when Eleva cannot pay the top-up', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const { stripe, createRefund } = fakeStripe();
    createRefund.mockRejectedValueOnce(new Error('Insufficient funds in Stripe account'));
    expect(await topUpBeforeRelease(stripe, transfer, 'ch_1')).toEqual({
      holdReason: 'discount top-up failed: Insufficient funds in Stripe account',
    });
  });
});
