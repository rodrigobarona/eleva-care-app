import {
  applyDatabasePayoutStatuses,
  applyPayoutStatuses,
  buildCustomerBreakdown,
  buildEarningsRecords,
  buildEarningsSummary,
  buildMonthlySeries,
  buildNextPayment,
  buildPackEarningsRecords,
  buildPayoutHistory,
  buildUpcomingRecords,
  type EarningsRecord,
  getEarningsStatusGroup,
} from '@/server/earnings';
import { describe, expect, it } from '@jest/globals';

describe('expert earnings aggregation', () => {
  const meetingMap = new Map([
    [
      'pi_scheduled',
      {
        stripePaymentIntentId: 'pi_scheduled',
        stripePaymentStatus: 'succeeded',
        stripeAmount: 10000,
        stripeApplicationFeeAmount: 1500,
        stripePayoutId: null,
        startTime: new Date('2026-03-04T10:00:00.000Z'),
        endTime: new Date('2026-03-04T11:00:00.000Z'),
        guestName: 'Alice',
        guestEmail: 'alice@example.com',
        eventId: 'event-1',
      },
    ],
    [
      'pi_paid_out',
      {
        stripePaymentIntentId: 'pi_paid_out',
        stripePaymentStatus: 'succeeded',
        stripeAmount: 12000,
        stripeApplicationFeeAmount: 1800,
        stripePayoutId: 'po_123',
        startTime: new Date('2026-03-10T10:00:00.000Z'),
        endTime: new Date('2026-03-10T11:00:00.000Z'),
        guestName: 'Alice',
        guestEmail: 'alice@example.com',
        eventId: 'event-2',
      },
    ],
    [
      'pi_refunded',
      {
        stripePaymentIntentId: 'pi_refunded',
        stripePaymentStatus: 'refunded',
        stripeAmount: 9000,
        stripeApplicationFeeAmount: 1350,
        stripePayoutId: null,
        startTime: new Date('2026-03-18T10:00:00.000Z'),
        endTime: new Date('2026-03-18T11:00:00.000Z'),
        guestName: 'Bruno',
        guestEmail: 'bruno@example.com',
        eventId: 'event-3',
      },
    ],
  ]);

  const records = buildEarningsRecords(
    [
      {
        id: 1,
        paymentIntentId: 'pi_scheduled',
        checkoutSessionId: 'cs_1',
        eventId: 'event-1',
        expertConnectAccountId: 'acct_1',
        expertClerkUserId: 'user_1',
        amount: 8500,
        currency: 'eur',
        platformFee: 1500,
        sessionStartTime: new Date('2026-03-04T10:00:00.000Z'),
        scheduledTransferTime: new Date('2026-03-05T10:00:00.000Z'),
        status: 'READY',
        transferId: null,
        payoutId: null,
        stripeErrorCode: null,
        stripeErrorMessage: null,
        retryCount: 0,
        requiresApproval: false,
        adminUserId: null,
        adminNotes: null,
        notifiedAt: null,
        guestName: 'Alice',
        guestEmail: 'alice@example.com',
        serviceName: 'Nutrition Session',
        created: new Date('2026-03-01T10:00:00.000Z'),
        updated: new Date('2026-03-01T10:00:00.000Z'),
      },
      {
        id: 2,
        paymentIntentId: 'pi_paid_out',
        checkoutSessionId: 'cs_2',
        eventId: 'event-2',
        expertConnectAccountId: 'acct_1',
        expertClerkUserId: 'user_1',
        amount: 10200,
        currency: 'eur',
        platformFee: 1800,
        sessionStartTime: new Date('2026-03-10T10:00:00.000Z'),
        scheduledTransferTime: new Date('2026-03-11T10:00:00.000Z'),
        status: 'PAID_OUT',
        transferId: 'tr_1',
        payoutId: 'po_123',
        stripeErrorCode: null,
        stripeErrorMessage: null,
        retryCount: 0,
        requiresApproval: false,
        adminUserId: null,
        adminNotes: null,
        notifiedAt: null,
        guestName: 'Alice',
        guestEmail: 'alice@example.com',
        serviceName: 'Breathwork Session',
        created: new Date('2026-03-08T10:00:00.000Z'),
        updated: new Date('2026-03-08T10:00:00.000Z'),
      },
      {
        id: 3,
        paymentIntentId: 'pi_refunded',
        checkoutSessionId: 'cs_3',
        eventId: 'event-3',
        expertConnectAccountId: 'acct_1',
        expertClerkUserId: 'user_1',
        amount: 7650,
        currency: 'eur',
        platformFee: 1350,
        sessionStartTime: new Date('2026-03-18T10:00:00.000Z'),
        scheduledTransferTime: new Date('2026-03-19T10:00:00.000Z'),
        status: 'COMPLETED',
        transferId: 'tr_2',
        payoutId: null,
        stripeErrorCode: null,
        stripeErrorMessage: null,
        retryCount: 0,
        requiresApproval: false,
        adminUserId: null,
        adminNotes: null,
        notifiedAt: null,
        guestName: 'Bruno',
        guestEmail: 'bruno@example.com',
        serviceName: 'Coaching Session',
        created: new Date('2026-03-15T10:00:00.000Z'),
        updated: new Date('2026-03-15T10:00:00.000Z'),
      },
    ] as any,
    meetingMap as any,
  );
  const packRecords = buildPackEarningsRecords([
    {
      id: 'pack_purchase_1',
      packId: 'pack_1',
      eventId: 'event-pack-1',
      expertClerkUserId: 'user_1',
      buyerEmail: 'alice@example.com',
      buyerName: 'Alice',
      packNameSnapshot: 'Transformation Pack',
      eventNameSnapshot: 'Nutrition Session',
      stripeSessionId: 'cs_pack_1',
      stripePaymentIntentId: 'pi_pack_1',
      currency: 'eur',
      grossAmount: 30000,
      platformFeeAmount: 4500,
      netAmount: 25500,
      refundedAmount: 0,
      status: 'active',
      maxRedemptions: 5,
      createdAt: new Date('2026-03-20T10:00:00.000Z'),
      packName: 'Transformation Pack',
      packCurrency: 'eur',
      packPrice: 30000,
    },
  ] as any);
  const mergedRecords = [...records, ...packRecords];

  it('maps transfer and meeting states into expert-friendly status groups', () => {
    expect(getEarningsStatusGroup('READY', 'succeeded')).toBe('scheduled');
    expect(getEarningsStatusGroup('COMPLETED', 'succeeded')).toBe('available');
    expect(getEarningsStatusGroup('PAID_OUT', 'succeeded')).toBe('paid_out');
    expect(getEarningsStatusGroup('COMPLETED', 'refunded')).toBe('refunded');
    expect(getEarningsStatusGroup('FAILED', 'failed')).toBe('issue');
  });

  it('caps the expert share at what the client paid when a discount exceeds Eleva fee', () => {
    const discountedRecords = buildEarningsRecords(
      [
        {
          id: 4,
          paymentIntentId: 'pi_discounted',
          checkoutSessionId: 'cs_discounted',
          eventId: 'event-4',
          expertConnectAccountId: 'acct_1',
          expertClerkUserId: 'user_1',
          amount: 5950,
          currency: 'eur',
          platformFee: 1050,
          sessionStartTime: new Date('2026-04-21T09:00:00.000Z'),
          scheduledTransferTime: new Date('2026-04-22T09:00:00.000Z'),
          status: 'READY',
          transferId: null,
          payoutId: null,
          stripeErrorCode: null,
          stripeErrorMessage: null,
          retryCount: 0,
          requiresApproval: false,
          adminUserId: null,
          adminNotes: null,
          notifiedAt: null,
          guestName: 'Rodrigo Barona',
          guestEmail: 'rodrigo@example.com',
          serviceName: 'Session',
          created: new Date('2026-04-15T23:30:00.000Z'),
          updated: new Date('2026-04-15T23:30:00.000Z'),
        },
      ] as any,
      new Map([
        [
          'pi_discounted',
          {
            stripePaymentIntentId: 'pi_discounted',
            stripePaymentStatus: 'succeeded',
            stripeAmount: 700,
            stripeApplicationFeeAmount: null,
            stripePayoutId: null,
            startTime: new Date('2026-04-21T09:00:00.000Z'),
            endTime: new Date('2026-04-21T10:00:00.000Z'),
            guestName: 'Rodrigo Barona',
            guestEmail: 'rodrigo@example.com',
            eventId: 'event-4',
          },
        ],
      ]) as any,
    );

    expect(discountedRecords[0]).toMatchObject({
      grossAmount: 700,
      // Eleva covers discounts only out of its fee: expert gets what was paid
      netAmount: 700,
      platformFeeAmount: 0,
    });
  });

  it('builds summaries excluding refunded sessions from active earnings totals', () => {
    const summary = buildEarningsSummary(records);

    expect(summary.totalSessions).toBe(2);
    expect(summary.totalCustomers).toBe(1);
    expect(summary.grossAmount).toBe(22000);
    expect(summary.netAmount).toBe(18700);
    expect(summary.platformFeeAmount).toBe(3300);
    expect(summary.scheduledAmount).toBe(8500);
    expect(summary.availableAmount).toBe(0);
    expect(summary.paidOutAmount).toBe(10200);
    expect(summary.refundedAmount).toBe(7650);
    expect(summary.nextPayoutDate).toBe('2026-03-05T10:00:00.000Z');
  });

  it('adds pack sales into totals without inflating session counts', () => {
    const summary = buildEarningsSummary(mergedRecords);

    expect(summary.totalLineItems).toBe(3);
    expect(summary.totalSessions).toBe(2);
    expect(summary.totalPackSales).toBe(1);
    expect(summary.totalCustomers).toBe(1);
    expect(summary.grossAmount).toBe(52000);
    expect(summary.netAmount).toBe(44200);
    expect(summary.platformFeeAmount).toBe(7800);
    expect(summary.scheduledAmount).toBe(8500);
    expect(summary.paidOutAmount).toBe(10200);
  });

  it('aggregates customer and monthly views from the same record set', () => {
    const customerBreakdown = buildCustomerBreakdown(mergedRecords);
    const monthlySeries = buildMonthlySeries(mergedRecords, 2026);

    expect(customerBreakdown).toHaveLength(1);
    expect(customerBreakdown[0]).toMatchObject({
      customerName: 'Alice',
      sessionsCount: 2,
      packSalesCount: 1,
      grossAmount: 52000,
      netAmount: 44200,
      paidOutAmount: 10200,
      scheduledAmount: 8500,
    });

    expect(monthlySeries[2]).toMatchObject({
      month: 3,
      netAmount: 44200,
      sessionNetAmount: 18700,
      packNetAmount: 25500,
      // Sessions in the bank; pack sales have their own series
      paidOutAmount: 10200,
      upcomingAmount: 8500,
      grossAmount: 52000,
    });
  });

  it('excludes cancelled pack purchases from monthly totals and paid bar', () => {
    const cancelledPack = buildPackEarningsRecords([
      {
        id: 'pack_cancelled',
        packId: 'pack_1',
        eventId: 'event-pack-1',
        expertClerkUserId: 'user_1',
        buyerEmail: 'bob@example.com',
        buyerName: 'Bob',
        packNameSnapshot: 'Pack',
        eventNameSnapshot: 'Event',
        stripeSessionId: 'cs_pack_cancelled',
        stripePaymentIntentId: 'pi_pack_cancelled',
        currency: 'eur',
        grossAmount: 10000,
        platformFeeAmount: 1500,
        netAmount: 8500,
        // Cancelled before expert cancellations existed: refunded in full.
        refundedAmount: 10000,
        cancellationReason: null,
        status: 'cancelled',
        maxRedemptions: 5,
        createdAt: new Date('2026-03-21T10:00:00.000Z'),
        packName: 'Pack',
        packCurrency: 'eur',
        packPrice: 10000,
      },
    ] as any);

    const monthlySeries = buildMonthlySeries(cancelledPack, 2026);
    const march = monthlySeries[2];
    expect(march.netAmount).toBe(0);
    expect(march.packNetAmount).toBe(0);
    expect(march.paidOutAmount).toBe(0);
  });

  it('counts what the expert keeps after a partial pack refund, and nothing after a full one', () => {
    const pack = (overrides: Record<string, unknown>) => ({
      id: 'pack_refund',
      packId: 'pack_1',
      eventId: 'event-pack-1',
      expertClerkUserId: 'user_1',
      buyerEmail: 'carla@example.com',
      buyerName: 'Carla',
      packNameSnapshot: 'Pack',
      eventNameSnapshot: 'Event',
      stripeSessionId: 'cs_pack_refund',
      stripePaymentIntentId: 'pi_pack_refund',
      currency: 'eur',
      grossAmount: 32500,
      platformFeeAmount: 4875,
      netAmount: 27625,
      refundedAmount: 0,
      status: 'active',
      maxRedemptions: 5,
      createdAt: new Date('2026-03-21T10:00:00.000Z'),
      packName: 'Pack',
      packCurrency: 'eur',
      packPrice: 32500,
      ...overrides,
    });

    // Cancelled with the 4 unused sessions refunded (€260 of €325).
    const [partial] = buildPackEarningsRecords([
      pack({ status: 'cancelled', cancellationReason: 'client_requested', refundedAmount: 26000 }),
    ] as any);
    expect(partial).toMatchObject({ statusGroup: 'sale', grossAmount: 6500, netAmount: 5525 });
    expect(buildMonthlySeries([partial], 2026)[2].packNetAmount).toBe(5525);

    const [full] = buildPackEarningsRecords([
      pack({
        status: 'cancelled',
        cancellationReason: 'expert_unavailable',
        refundedAmount: 32500,
      }),
    ] as any);
    expect(full).toMatchObject({ statusGroup: 'refunded', netAmount: 27625 });
    expect(buildMonthlySeries([full], 2026)[2].packNetAmount).toBe(0);

    // Cancelled before experts could cancel packs: shown as before, not counted.
    const [legacy] = buildPackEarningsRecords([
      pack({ status: 'cancelled', cancellationReason: null, refundedAmount: 32500 }),
    ] as any);
    expect(legacy).toMatchObject({ statusGroup: 'sale', netAmount: 27625 });
    expect(buildMonthlySeries([legacy], 2026)[2].packNetAmount).toBe(0);

    // One session given back while the pack stays active (€65 of €325).
    const [active] = buildPackEarningsRecords([pack({ refundedAmount: 6500 })] as any);
    expect(active).toMatchObject({ statusGroup: 'sale', grossAmount: 26000, netAmount: 22100 });
  });

  it('shows the discount code a client used, with the price before it', () => {
    // €80 session, €10 code: client paid €70, Eleva's fee €2, expert €68.
    const [discounted, plain] = buildEarningsRecords(
      [
        { ...transfer(11, 'pi_code', 'PAID_OUT'), amount: 6800, platformFee: 200 },
        transfer(12, 'pi_plain', 'PAID_OUT'),
      ] as any,
      new Map([
        [
          'pi_code',
          {
            ...meeting('pi_code'),
            stripeAmount: 7000,
            stripeApplicationFeeAmount: 200,
            listAmount: 8000,
            discountCode: 'NATAL10',
          },
        ],
        ['pi_plain', { ...meeting('pi_plain'), listAmount: 8000, discountCode: null }],
      ]) as any,
    );
    expect(discounted).toMatchObject({
      grossAmount: 7000,
      platformFeeAmount: 200,
      netAmount: 6800,
      discountAmount: 1000,
      discountCode: 'NATAL10',
    });
    expect(plain).toMatchObject({ grossAmount: 8000, discountAmount: 0, discountCode: null });
  });

  it('treats an unpaid Multibanco booking as waiting for payment, not as earnings', () => {
    expect(getEarningsStatusGroup('PENDING', 'pending')).toBe('awaiting_payment');
    expect(getEarningsStatusGroup('PENDING', 'processing')).toBe('awaiting_payment');
    // READY means payment_intent.succeeded already confirmed the payment
    expect(getEarningsStatusGroup('READY', 'pending')).toBe('scheduled');
    expect(getEarningsStatusGroup('PENDING', 'succeeded')).toBe('scheduled');

    const [unpaid] = buildEarningsRecords(
      [{ ...transfer(9, 'pi_mb', 'PENDING'), amount: 6800, platformFee: 1200 }] as any,
      new Map([['pi_mb', { ...meeting('pi_mb'), stripePaymentStatus: 'pending' }]]) as any,
    );
    const summary = buildEarningsSummary([unpaid]);
    expect(summary.netAmount).toBe(0);
    expect(summary.awaitingPaymentAmount).toBe(6800);
    expect(summary.scheduledAmount).toBe(0);
  });

  it('uses the event name and estimates the bank date for unpaid-out sessions', () => {
    const now = new Date('2026-12-01T12:00:00.000Z');
    const [record] = buildEarningsRecords(
      [
        {
          ...transfer(10, 'pi_est', 'PENDING'),
          serviceName: null,
          sessionStartTime: new Date('2026-12-03T11:00:00.000Z'),
          scheduledTransferTime: new Date('2026-12-04T12:00:00.000Z'),
        },
      ] as any,
      new Map([
        [
          'pi_est',
          {
            ...meeting('pi_est'),
            startTime: new Date('2026-12-03T11:00:00.000Z'),
            endTime: new Date('2026-12-03T12:00:00.000Z'),
          },
        ],
      ]) as any,
      {
        eventsById: new Map([['event-x', { name: 'Physical therapy', durationInMinutes: 60 }]]),
        now,
      },
    );

    // No name saved at checkout: the event's name fills it
    expect(record.serviceName).toBe('Physical therapy');
    // Released by the 08:00 UTC transfer job on Sat 5 Dec, paid out by the
    // 06:00 UTC payout job on Sun 6 Dec, in the bank 2 business days later.
    expect(record.bankDate?.toISOString()).toBe('2026-12-08T06:00:00.000Z');
    expect(record.bankDateIsEstimate).toBe(true);
  });

  it('marks paid-out sessions whose payout is still in transit as on the way', () => {
    const [paid, transit, failed] = applyPayoutStatuses(
      [
        { ...base('a'), statusGroup: 'paid_out', payoutId: 'po_paid' },
        { ...base('b'), statusGroup: 'paid_out', payoutId: 'po_transit' },
        { ...base('c'), statusGroup: 'paid_out', payoutId: 'po_failed' },
      ],
      [
        payout('po_paid', 'paid', '2026-11-27T00:00:00.000Z'),
        payout('po_transit', 'in_transit', '2026-12-02T00:00:00.000Z'),
        payout('po_failed', 'failed', '2026-12-01T00:00:00.000Z'),
      ],
    );

    expect(paid).toMatchObject({ statusGroup: 'paid_out', bankDateIsEstimate: false });
    expect(paid.bankDate?.toISOString()).toBe('2026-11-27T00:00:00.000Z');
    expect(transit.statusGroup).toBe('on_the_way');
    expect(transit.bankDate?.toISOString()).toBe('2026-12-02T00:00:00.000Z');
    expect(failed).toMatchObject({ statusGroup: 'issue', bankDate: null });
  });

  it('always splits the total into the four buckets', () => {
    const all: EarningsRecord[] = [
      { ...base('s'), statusGroup: 'scheduled', rawStatus: 'PENDING', netAmount: 6800 },
      { ...base('r'), statusGroup: 'available', rawStatus: 'COMPLETED', netAmount: 5950 },
      { ...base('w'), statusGroup: 'on_the_way', rawStatus: 'PAID_OUT', netAmount: 6800 },
      { ...base('p'), statusGroup: 'paid_out', rawStatus: 'PAID_OUT', netAmount: 7000 },
      {
        ...base('k'),
        sourceType: 'pack',
        statusGroup: 'sale',
        rawStatus: 'active',
        netAmount: 25500,
      },
      { ...base('m'), statusGroup: 'awaiting_payment', rawStatus: 'PENDING', netAmount: 6800 },
      { ...base('f'), statusGroup: 'issue', rawStatus: 'PENDING', netAmount: 6800 },
      { ...base('x'), statusGroup: 'refunded', rawStatus: 'REFUNDED', netAmount: 6800 },
    ];
    const summary = buildEarningsSummary(all);

    expect(summary.netAmount).toBe(
      summary.scheduledAmount +
        summary.availableAmount +
        summary.onTheWayAmount +
        summary.paidOutAmount +
        summary.packSalesAmount,
    );
    expect(summary.netAmount).toBe(52050);
    expect(summary).toMatchObject({
      onTheWayAmount: 6800,
      packSalesAmount: 25500,
      awaitingPaymentAmount: 6800,
      issueAmount: 6800,
      refundedAmount: 6800,
    });
  });

  it('picks the next payment: a payout on its way first, else the soonest estimated group', () => {
    const waitingA = {
      ...base('a'),
      statusGroup: 'scheduled' as const,
      netAmount: 6800,
      bankDate: new Date('2026-12-07T06:00:00.000Z'),
      bankDateIsEstimate: true,
    };
    const waitingB = { ...waitingA, id: 'b', bankDate: new Date('2026-12-07T09:00:00.000Z') };
    const later = { ...waitingA, id: 'c', bankDate: new Date('2026-12-15T06:00:00.000Z') };
    const transit = {
      ...base('t'),
      statusGroup: 'on_the_way' as const,
      payoutId: 'po_1',
      netAmount: 5000,
    };

    expect(buildNextPayment([], [later, waitingB, waitingA])).toMatchObject({
      kind: 'estimated',
      amount: 13600,
      bankBy: '2026-12-07T06:00:00.000Z',
      recordIds: ['a', 'b'],
    });

    expect(
      buildNextPayment(
        [payout('po_1', 'in_transit', '2026-12-02T00:00:00.000Z', 6000)],
        [waitingA, transit],
      ),
    ).toMatchObject({ kind: 'on_the_way', amount: 6000, recordIds: ['t'], otherAmount: 1000 });

    expect(buildNextPayment([], [])).toBeNull();
  });

  it('lists the period payouts with their sessions and unlinked balance', () => {
    const records = [
      { ...base('a'), statusGroup: 'paid_out' as const, payoutId: 'po_nov', netAmount: 5950 },
      { ...base('b'), statusGroup: 'paid_out' as const, payoutId: 'po_nov', netAmount: 6800 },
    ];
    const history = buildPayoutHistory(
      [
        payout('po_nov', 'paid', '2026-11-27T00:00:00.000Z', 12750),
        payout('po_sweep', 'paid', '2026-11-20T00:00:00.000Z', 25500),
        payout('po_oct', 'paid', '2026-10-30T00:00:00.000Z', 6800),
        payout('po_cancel', 'canceled', '2026-11-21T00:00:00.000Z', 100),
      ],
      records,
      { year: 2026, month: 11 },
    );

    expect(history.map((item) => item.id)).toEqual(['po_nov', 'po_sweep']);
    expect(history[0]).toMatchObject({ recordIds: ['a', 'b'], otherAmount: 0 });
    expect(history[1]).toMatchObject({ recordIds: [], otherAmount: 25500 });
  });

  it('lists upcoming sessions soonest first, unpaid vouchers last', () => {
    const upcoming = buildUpcomingRecords([
      { ...base('later'), statusGroup: 'scheduled', bankDate: new Date('2026-12-15T00:00:00Z') },
      { ...base('voucher'), statusGroup: 'awaiting_payment', bankDate: null },
      { ...base('soon'), statusGroup: 'on_the_way', bankDate: new Date('2026-12-02T00:00:00Z') },
      { ...base('done'), statusGroup: 'paid_out', bankDate: new Date('2026-11-01T00:00:00Z') },
    ]);

    expect(upcoming.map((record) => record.id)).toEqual(['soon', 'later', 'voucher']);
  });
  it('keeps the service name saved at checkout when the event was renamed', () => {
    const [record] = buildEarningsRecords(
      [{ ...transfer(11, 'pi_named', 'PAID_OUT'), serviceName: 'Pelvic floor assessment' }] as any,
      new Map() as any,
      { eventsById: new Map([['event-x', { name: 'Initial consult', durationInMinutes: 60 }]]) },
    );
    expect(record.serviceName).toBe('Pelvic floor assessment');
  });

  it('promises no bank date for a transfer still waiting for admin approval', () => {
    const [waiting, approved] = buildEarningsRecords(
      [
        { ...transfer(12, 'pi_a', 'PENDING'), requiresApproval: true },
        { ...transfer(13, 'pi_b', 'APPROVED'), requiresApproval: true },
      ] as any,
      new Map() as any,
      { now: new Date('2026-12-01T12:00:00.000Z') },
    );
    expect(waiting).toMatchObject({ statusGroup: 'scheduled', bankDate: null });
    expect(approved.bankDate).not.toBeNull();
  });

  it('groups sessions by month in the expert timezone', () => {
    // 00:30 on 1 July in Lisbon is still 30 June in UTC
    const start = new Date('2026-06-30T23:30:00.000Z');
    const [record] = buildEarningsRecords(
      [{ ...transfer(14, 'pi_tz', 'PAID_OUT'), sessionStartTime: start }] as any,
      new Map() as any,
      { timeZone: 'Europe/Lisbon' },
    );
    expect(record).toMatchObject({ activityYear: 2026, activityMonth: 7 });
    expect(buildMonthlySeries([record], 2026)[6].netAmount).toBe(6800);
  });

  it('without live Stripe data, a payout sent in the last days is on the way, not in the bank', () => {
    const now = new Date('2026-12-01T12:00:00.000Z');
    const [recent, old, arrived] = applyDatabasePayoutStatuses(
      [
        {
          ...base('recent'),
          payoutId: 'po_recent',
          statusUpdatedAt: new Date('2026-11-30T06:00:00.000Z'),
        },
        {
          ...base('old'),
          payoutId: 'po_old',
          statusUpdatedAt: new Date('2026-10-01T06:00:00.000Z'),
        },
        {
          ...base('arrived'),
          payoutId: 'po_arrived',
          statusUpdatedAt: new Date('2026-11-30T06:00:00.000Z'),
          bankDate: new Date('2026-12-01T00:00:00.000Z'),
        },
      ],
      now,
    );
    expect(recent.statusGroup).toBe('on_the_way');
    expect(old.statusGroup).toBe('paid_out');
    expect(arrived.statusGroup).toBe('paid_out');

    expect(buildNextPayment([], [recent])).toMatchObject({
      kind: 'on_the_way',
      amount: 6800,
      bankBy: null,
      recordIds: ['recent'],
    });
    // Sent first arrives first; rows without a payout id are never grouped
    const earlier = {
      ...recent,
      id: 'earlier',
      payoutId: 'po_earlier',
      statusUpdatedAt: new Date('2026-11-27T06:00:00.000Z'),
    };
    const orphan = {
      ...recent,
      id: 'orphan',
      payoutId: null,
      statusUpdatedAt: new Date('2026-11-20T06:00:00.000Z'),
    };
    expect(buildNextPayment([], [recent, orphan, earlier])).toMatchObject({
      amount: 6800,
      recordIds: ['earlier'],
    });
    expect(
      applyDatabasePayoutStatuses([{ ...orphan, statusGroup: 'paid_out' }], now)[0].statusGroup,
    ).toBe('paid_out');
  });
});

describe('client breakdown', () => {
  it('treats emails that differ only in casing or spaces as one client', () => {
    const breakdown = buildCustomerBreakdown([
      { ...base('a'), customerEmail: 'Ines@Example.com' },
      { ...base('b'), customerEmail: ' ines@example.com ' },
      { ...base('c'), customerEmail: 'other@example.com' },
    ]);

    expect(breakdown).toHaveLength(2);
    expect(breakdown[0]).toMatchObject({ sessionsCount: 2, grossAmount: 16000, netAmount: 13600 });
  });

  it('leaves refunded sessions out of what the client paid', () => {
    const breakdown = buildCustomerBreakdown([
      base('paid'),
      { ...base('refunded'), rawStatus: 'REFUNDED', statusGroup: 'refunded' },
    ]);

    expect(breakdown).toHaveLength(1);
    expect(breakdown[0]).toMatchObject({ sessionsCount: 1, grossAmount: 8000 });
  });
});

function transfer(id: number, paymentIntentId: string, status: string) {
  return {
    id,
    paymentIntentId,
    checkoutSessionId: `cs_${id}`,
    eventId: 'event-x',
    expertConnectAccountId: 'acct_1',
    expertClerkUserId: 'user_1',
    amount: 6800,
    currency: 'eur',
    platformFee: 1200,
    sessionStartTime: new Date('2026-12-03T11:00:00.000Z'),
    scheduledTransferTime: new Date('2026-12-04T12:00:00.000Z'),
    status,
    transferId: null,
    payoutId: null,
    requiresApproval: false,
    guestName: 'Client A',
    guestEmail: 'a@example.com',
    serviceName: 'Session',
    created: new Date('2026-11-28T10:00:00.000Z'),
    updated: new Date('2026-11-28T10:00:00.000Z'),
  };
}

function meeting(paymentIntentId: string) {
  return {
    stripePaymentIntentId: paymentIntentId,
    stripePaymentStatus: 'succeeded',
    stripeAmount: 8000,
    stripeApplicationFeeAmount: 1200,
    stripePayoutId: null,
    stripePayoutPaidAt: null,
    startTime: new Date('2026-12-03T11:00:00.000Z'),
    endTime: new Date('2026-12-03T12:00:00.000Z'),
    guestName: 'Client A',
    guestEmail: 'a@example.com',
    eventId: 'event-x',
  };
}

function base(id: string): EarningsRecord {
  return {
    id,
    sourceType: 'session',
    transferId: 1,
    packPurchaseId: null,
    paymentIntentId: `pi_${id}`,
    checkoutSessionId: `cs_${id}`,
    eventId: 'event-x',
    currency: 'EUR',
    grossAmount: 8000,
    netAmount: 6800,
    platformFeeAmount: 1200,
    discountAmount: 0,
    discountCode: null,
    paidAt: new Date('2026-11-01T00:00:00.000Z'),
    activityDate: new Date('2026-11-05T10:00:00.000Z'),
    activityYear: 2026,
    activityMonth: 11,
    sessionStartTime: new Date('2026-11-05T10:00:00.000Z'),
    sessionEndTime: new Date('2026-11-05T11:00:00.000Z'),
    scheduledTransferTime: new Date('2026-11-06T10:00:00.000Z'),
    customerName: 'Client',
    customerEmail: 'client@example.com',
    serviceName: 'Physical therapy',
    sourceLabel: 'Session',
    payoutId: null,
    bankDate: null,
    bankDateIsEstimate: false,
    rawStatus: 'PAID_OUT',
    statusUpdatedAt: new Date('2026-11-07T06:00:00.000Z'),
    customerPaymentStatus: 'succeeded',
    statusGroup: 'paid_out',
    statusLabel: '',
  };
}

function payout(id: string, status: string, arrivalDate: string, amount = 6800) {
  return { id, amount, currency: 'EUR', status, arrivalDate, createdAt: arrivalDate };
}
