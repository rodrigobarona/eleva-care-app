import {
  planFeeInvoiceImport,
  type ResolvedDocument,
  type StoredInvoiceRef,
  stripeIdsOnDocument,
} from '@/server/invoicing/import-plan';

function invoice(number: number, overrides: Partial<ResolvedDocument> = {}): ResolvedDocument {
  return {
    id: `${100 + number}`,
    documentNo: `FT ELEVA/${number}`,
    documentType: 'FT',
    seriesPrefix: 'ELEVA',
    status: 3,
    date: '2026-10-13',
    grossCents: 1050,
    netCents: 854,
    vatCents: 196,
    currency: 'eur',
    receiptIds: [`${500 + number}`],
    communicationStatus: 'success',
    externalReference: `ch_${number}`,
    customerId: '17',
    lineDescriptions: [],
    chargeId: `ch_${number}`,
    paymentIntentId: `pi_${number}`,
    receiptNo: `RC ELEVA/${number}`,
    ...overrides,
  };
}

const transfer = (number: number, expertClerkUserId = 'expert_a') => ({
  id: number,
  paymentIntentId: `pi_${number}`,
  expertClerkUserId,
});

function stored(number: number, overrides: Partial<StoredInvoiceRef> = {}): StoredInvoiceRef {
  return {
    toconlineDocumentId: `${100 + number}`,
    toconlineCustomerId: '17',
    expertClerkUserId: 'expert_a',
    paymentTransferId: number,
    packPurchaseId: null,
    stripeChargeId: `ch_${number}`,
    ...overrides,
  };
}

describe('planFeeInvoiceImport', () => {
  it('attaches each invoice to its session or pack sale', () => {
    const plan = planFeeInvoiceImport({
      documents: [invoice(1), invoice(2, { customerId: '18' })],
      transfers: [transfer(1)],
      packs: [{ id: 'pack-2', paymentIntentId: 'pi_2', expertClerkUserId: 'expert_b' }],
      stored: [],
    });

    expect(plan.added).toBe(2);
    expect(plan.skipped).toEqual([]);
    expect(plan.warnings).toEqual([]);
    expect(plan.customerExperts).toEqual({ '17': 'expert_a', '18': 'expert_b' });
    expect(plan.billingCustomers).toEqual({ expert_a: '17', expert_b: '18' });
    expect(plan.invoices[0]).toEqual({
      toconlineDocumentId: '101',
      toconlineDocumentNo: 'FT ELEVA/1',
      toconlineCustomerId: '17',
      toconlineReceiptId: '501',
      toconlineReceiptNo: 'RC ELEVA/1',
      atStatus: 'success',
      expertClerkUserId: 'expert_a',
      paymentTransferId: 1,
      packPurchaseId: null,
      stripeChargeId: 'ch_1',
      stripePaymentIntentId: 'pi_1',
      currency: 'eur',
      grossAmount: 1050,
      netAmount: 854,
      vatAmount: 196,
      invoiceDate: '2026-10-13',
      status: 'issued',
    });
    expect(plan.invoices[1]).toMatchObject({
      expertClerkUserId: 'expert_b',
      paymentTransferId: null,
      packPurchaseId: 'pack-2',
    });
  });

  it('skips drafts, other document types and documents without amounts', () => {
    const plan = planFeeInvoiceImport({
      documents: [
        invoice(1, { status: 0, documentNo: '' }),
        invoice(2, { documentType: 'NC' }),
        invoice(3, { netCents: null }),
      ],
      transfers: [transfer(1), transfer(2), transfer(3)],
      packs: [],
      stored: [],
    });
    expect(plan.invoices).toEqual([]);
    // A draft has no number yet, so it sorts after the numbered documents.
    expect(plan.skipped).toEqual([
      { documentId: '102', documentNo: 'FT ELEVA/2', reason: 'not_an_invoice' },
      { documentId: '103', documentNo: 'FT ELEVA/3', reason: 'no_amounts' },
      { documentId: '101', documentNo: '#101', reason: 'draft' },
    ]);
  });

  it('gives an unmatched invoice to the expert its TOConline customer belongs to', () => {
    const plan = planFeeInvoiceImport({
      documents: [invoice(1), invoice(5, { paymentIntentId: null, chargeId: null })],
      transfers: [transfer(1)],
      packs: [],
      stored: [],
    });
    expect(plan.customerExperts).toEqual({ '17': 'expert_a' });
    expect(plan.invoices[1]).toMatchObject({
      toconlineDocumentNo: 'FT ELEVA/5',
      expertClerkUserId: 'expert_a',
      paymentTransferId: null,
      stripeChargeId: null,
    });
  });

  it('does not guess when a TOConline customer is shared by two experts', () => {
    const plan = planFeeInvoiceImport({
      documents: [
        invoice(1),
        invoice(2),
        invoice(3),
        invoice(5, { paymentIntentId: null, chargeId: null }),
      ],
      transfers: [transfer(1), transfer(2), transfer(3, 'expert_b')],
      packs: [],
      stored: [],
    });

    // FT ELEVA/5 could be either expert's: nobody gets to see it.
    expect(plan.invoices.map((item) => item.toconlineDocumentNo)).toEqual([
      'FT ELEVA/1',
      'FT ELEVA/2',
      'FT ELEVA/3',
    ]);
    expect(plan.skipped).toEqual([
      { documentId: '105', documentNo: 'FT ELEVA/5', reason: 'no_expert' },
    ]);
    expect(plan.customerExperts).toEqual({});
    // Nor are the customer's details copied to either of them.
    expect(plan.billingCustomers).toEqual({});
    expect(plan.warnings).toEqual([
      'TOConline customer 17 has invoices for more than one expert; its unmatched invoices are skipped.',
    ]);
  });

  it('copies details from the customer of the latest matched invoice only', () => {
    const plan = planFeeInvoiceImport({
      documents: [
        invoice(1, { customerId: '17' }),
        invoice(2, { customerId: '18' }),
        // Voided, and issued to someone else's customer by mistake.
        invoice(3, { customerId: '21', status: 4 }),
        // Not matched to any payment.
        invoice(4, { customerId: '22', paymentIntentId: null, chargeId: null }),
      ],
      transfers: [transfer(1), transfer(2), transfer(3)],
      packs: [],
      stored: [stored(4, { toconlineCustomerId: '22', paymentTransferId: null })],
    });
    expect(plan.billingCustomers).toEqual({ expert_a: '18' });
    expect(plan.customerExperts).toEqual({ '17': 'expert_a', '18': 'expert_a' });
  });

  it('skips an invoice nobody can be found for', () => {
    const plan = planFeeInvoiceImport({
      documents: [invoice(1, { customerId: '99', paymentIntentId: null })],
      transfers: [],
      packs: [],
      stored: [],
    });
    expect(plan.invoices).toEqual([]);
    expect(plan.skipped).toEqual([
      { documentId: '101', documentNo: 'FT ELEVA/1', reason: 'no_expert' },
    ]);
  });

  it('never links two invoices to the same session or charge', () => {
    const plan = planFeeInvoiceImport({
      documents: [invoice(2, { paymentIntentId: 'pi_1', chargeId: 'ch_1' }), invoice(1)],
      transfers: [transfer(1)],
      packs: [],
      stored: [],
    });
    // The earlier invoice (lower number) keeps the session.
    expect(plan.invoices.map((item) => [item.toconlineDocumentNo, item.paymentTransferId])).toEqual(
      [
        ['FT ELEVA/1', 1],
        ['FT ELEVA/2', null],
      ],
    );
    expect(plan.invoices[1].stripeChargeId).toBeNull();
    expect(plan.warnings).toEqual([
      'FT ELEVA/2: the session already has another invoice; left unlinked.',
      'FT ELEVA/2: another invoice already uses the same Stripe charge.',
    ]);
  });

  it('keeps a link the app already stored, even against an earlier invoice', () => {
    const plan = planFeeInvoiceImport({
      documents: [invoice(1, { paymentIntentId: 'pi_9' }), invoice(9)],
      transfers: [transfer(9)],
      packs: [],
      stored: [stored(9)],
    });
    expect(plan.added).toBe(1);
    expect(plan.invoices.map((item) => item.paymentTransferId)).toEqual([null, 9]);
  });

  it('is stable when run again over what it stored', () => {
    const documents = [invoice(1), invoice(2)];
    const transfers = [transfer(1), transfer(2)];
    const first = planFeeInvoiceImport({ documents, transfers, packs: [], stored: [] });
    const again = planFeeInvoiceImport({
      documents,
      transfers,
      packs: [],
      stored: first.invoices,
    });
    expect(again.added).toBe(0);
    expect(again.invoices).toEqual(first.invoices);
    expect(again.warnings).toEqual([]);
  });

  it('frees the session of a voided invoice for its replacement', () => {
    const plan = planFeeInvoiceImport({
      documents: [invoice(1, { status: 4 }), invoice(2, { paymentIntentId: 'pi_1' })],
      transfers: [transfer(1)],
      packs: [],
      stored: [stored(1)],
    });
    expect(plan.invoices[0]).toMatchObject({
      status: 'voided',
      paymentTransferId: null,
      stripeChargeId: null,
    });
    expect(plan.invoices[1]).toMatchObject({ status: 'issued', paymentTransferId: 1 });
    expect(plan.warnings).toEqual([]);
  });

  it('frees it for an earlier invoice too, in the same run', () => {
    const plan = planFeeInvoiceImport({
      documents: [
        invoice(5, { paymentIntentId: 'pi_9', chargeId: 'ch_9' }),
        invoice(9, { status: 4 }),
      ],
      transfers: [transfer(9)],
      packs: [],
      stored: [stored(9), stored(5, { paymentTransferId: null, stripeChargeId: null })],
    });
    expect(plan.invoices.map((item) => [item.toconlineDocumentNo, item.paymentTransferId])).toEqual(
      [
        ['FT ELEVA/5', 9],
        ['FT ELEVA/9', null],
      ],
    );
    expect(plan.invoices[0].stripeChargeId).toBe('ch_9');
    expect(plan.warnings).toEqual([]);
  });
});

describe('planFeeInvoiceImport, after something changed in TOConline', () => {
  it('gives the session of a voided invoice to one replacement only', () => {
    const plan = planFeeInvoiceImport({
      documents: [
        invoice(5, { paymentIntentId: 'pi_9', chargeId: 'ch_9' }),
        invoice(9, { status: 4 }),
        invoice(10, { paymentIntentId: 'pi_9', chargeId: 'ch_9' }),
      ],
      transfers: [transfer(9)],
      packs: [],
      stored: [stored(9)],
    });

    expect(plan.invoices.map((item) => [item.toconlineDocumentNo, item.paymentTransferId])).toEqual(
      [
        ['FT ELEVA/5', 9],
        ['FT ELEVA/9', null],
        ['FT ELEVA/10', null],
      ],
    );
    expect(plan.warnings).toEqual([
      'FT ELEVA/10: the session already has another invoice; left unlinked.',
      'FT ELEVA/10: another invoice already uses the same Stripe charge.',
    ]);
  });

  it('stops trusting a guessed expert once the customer is shared', () => {
    // FT ELEVA/5 was given to expert_a when customer 17 was only theirs.
    const guessed = stored(5, { paymentTransferId: null, stripeChargeId: null });
    const plan = planFeeInvoiceImport({
      documents: [invoice(1), invoice(2), invoice(5, { paymentIntentId: null, chargeId: null })],
      transfers: [transfer(1), transfer(2, 'expert_b')],
      packs: [],
      stored: [guessed],
    });

    expect(plan.invoices.map((item) => item.toconlineDocumentNo)).toEqual([
      'FT ELEVA/1',
      'FT ELEVA/2',
    ]);
    expect(plan.skipped).toEqual([
      { documentId: '105', documentNo: 'FT ELEVA/5', reason: 'no_expert' },
    ]);
  });

  it('keeps an expert a payment once proved, even if the payment row is gone', () => {
    const plan = planFeeInvoiceImport({
      documents: [invoice(1)],
      transfers: [],
      packs: [],
      stored: [stored(1)],
    });
    expect(plan.invoices[0]).toMatchObject({ expertClerkUserId: 'expert_a' });
  });
});

describe('stripeIdsOnDocument', () => {
  it('reads the charge from the reference field', () => {
    expect(
      stripeIdsOnDocument({ externalReference: 'py_3T7BabcdEFGH1234', lineDescriptions: [] }),
    ).toEqual({
      reference: { chargeId: 'py_3T7BabcdEFGH1234', paymentIntentId: null },
      lines: { chargeId: null, paymentIntentId: null },
    });
  });

  it('reads the ids the first invoices carry in their line text', () => {
    const ids = stripeIdsOnDocument({
      externalReference: '',
      lineDescriptions: [
        'Taxa de Serviço (fee_1SoQabcdefgh)\n#pi_3SoQabcdefgh\nCliente: cus_Tabcdefgh\npy_1SoQabcdefgh',
      ],
    });
    expect(ids.reference).toEqual({ chargeId: null, paymentIntentId: null });
    expect(ids.lines).toEqual({ chargeId: 'py_1SoQabcdefgh', paymentIntentId: 'pi_3SoQabcdefgh' });
  });

  it('ignores placeholders and lookalikes', () => {
    expect(
      stripeIdsOnDocument({
        externalReference: 'copy_abcdefgh1234',
        lineDescriptions: ['#pi_XXXX', 'happy_abcdefgh1234'],
      }),
    ).toEqual({
      reference: { chargeId: null, paymentIntentId: null },
      lines: { chargeId: null, paymentIntentId: null },
    });
  });
});
