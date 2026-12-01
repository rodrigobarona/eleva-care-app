import {
  formatAppointmentForClient,
  handlePaidVoucherWithoutBooking,
} from '@/app/api/webhooks/stripe/handlers/payment';
import { db } from '@/drizzle/db';
import { triggerWorkflow } from '@/lib/integrations/email/trigger';
import { findFullRefund, refundUnfulfilledBooking } from '@/lib/payments/refunds';
import type Stripe from 'stripe';

jest.mock('@/lib/payments/refunds', () => ({
  findFullRefund: jest.fn(),
  refundUnfulfilledBooking: jest.fn(),
  refundConflictingBooking: jest.fn(),
}));
const mockDeleteWhere = jest.fn();
jest.mock('@/drizzle/db', () => ({
  db: {
    query: {
      UserTable: { findFirst: jest.fn().mockResolvedValue(null) },
      MeetingTable: { findFirst: jest.fn() },
    },
    delete: jest.fn(() => ({ where: mockDeleteWhere })),
  },
}));
jest.mock('@/lib/integrations/stripe', () => ({ stripe: {}, withRetry: jest.fn() }));
jest.mock('@/lib/integrations/email/email-service');
jest.mock('@/lib/integrations/email/trigger');
jest.mock('@/server/localized-content', () => ({
  getLocalizedEventName: jest.fn().mockResolvedValue('Sessão de fisioterapia'),
  localizeEventName: jest.fn(),
}));

const refund = refundUnfulfilledBooking as unknown as jest.Mock;
const fullRefund = findFullRefund as unknown as jest.Mock;
const findMeeting = db.query.MeetingTable.findFirst as unknown as jest.Mock;
const HOUR = 60 * 60 * 1000;

const paymentIntent = {
  id: 'pi_mb',
  amount: 8000,
  created: Math.floor((Date.now() - 5 * 24 * HOUR) / 1000), // voucher made 5 days ago
  metadata: { session_id: 'cs_mb' },
} as unknown as Stripe.PaymentIntent;

const meetingData = {
  id: 'evt',
  expert: 'user_expert',
  guest: 'guest@example.com',
  guestName: 'Guest',
  start: '2026-12-10T10:00:00.000Z',
};

const paidHoursAgo = (hours: number) => ({ eventCreatedAt: new Date(Date.now() - hours * HOUR) });

describe('handlePaidVoucherWithoutBooking', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
    fullRefund.mockResolvedValue(null);
    findMeeting.mockResolvedValue(undefined);
    refund.mockResolvedValue({ refund: { id: 're_1', amount: 8000 }, alreadyRefunded: false });
  });

  it('retries while the payment event is recent, even if the voucher is days old', async () => {
    await expect(
      handlePaidVoucherWithoutBooking(paymentIntent, null, meetingData, paidHoursAgo(1)),
    ).rejects.toThrow('has no booking yet');
    expect(refund).not.toHaveBeenCalled();
  });

  it('refunds in full and releases the held slot once the window has passed', async () => {
    await handlePaidVoucherWithoutBooking(paymentIntent, null, meetingData, paidHoursAgo(7));

    expect(refund).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentIntentId: 'pi_mb',
        idempotencyKey: 'paid-without-booking:pi_mb',
      }),
    );
    expect(db.delete).toHaveBeenCalled();
  });

  it('stops quietly (no retry) when the payment is already refunded', async () => {
    fullRefund.mockResolvedValue({ id: 're_checkout' });

    await expect(
      handlePaidVoucherWithoutBooking(paymentIntent, null, meetingData, paidHoursAgo(1)),
    ).resolves.toBeUndefined();
    expect(refund).not.toHaveBeenCalled();
    expect(db.delete).toHaveBeenCalled();
  });

  it('does not refund when the booking was created meanwhile', async () => {
    findMeeting.mockResolvedValue({ id: 'meeting-1' });

    await handlePaidVoucherWithoutBooking(paymentIntent, null, meetingData, paidHoursAgo(7));
    expect(refund).not.toHaveBeenCalled();
  });

  it('tells the client the session time in their own timezone and language', async () => {
    const sendEmail = triggerWorkflow as unknown as jest.Mock;
    const brazilianPayment = {
      ...paymentIntent,
      metadata: {
        ...paymentIntent.metadata,
        meeting: JSON.stringify({ locale: 'pt-BR' }),
      },
    } as unknown as Stripe.PaymentIntent;

    await handlePaidVoucherWithoutBooking(
      brazilianPayment,
      null,
      { ...meetingData, timezone: 'America/Sao_Paulo' },
      paidHoursAgo(7),
    );

    // 10:00 UTC is 07:00 in São Paulo; Brazilian Portuguese is stored as 'br'
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowId: 'payment-universal',
        payload: expect.objectContaining({
          eventType: 'refunded',
          locale: 'br',
          refundDetails: expect.objectContaining({
            serviceName: 'Sessão de fisioterapia',
            appointmentDate: 'quinta-feira, 10 de dezembro de 2026',
            appointmentTime: expect.stringMatching(/^07:00 BRT$/),
          }),
        }),
      }),
    );
  });
});

describe('formatAppointmentForClient', () => {
  const start = new Date('2026-07-15T10:00:00.000Z');

  afterEach(() => jest.restoreAllMocks());

  it('uses the client timezone and European Portuguese for pt', () => {
    expect(formatAppointmentForClient(start, 'pt', 'Europe/Lisbon')).toEqual({
      appointmentDate: 'quarta-feira, 15 de julho de 2026',
      appointmentTime: expect.stringMatching(/^11:00 (WEST|GMT\+1)$/),
    });
  });

  it('labels the time as UTC when the timezone is missing or unknown', () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect(formatAppointmentForClient(start, 'en', undefined).appointmentTime).toMatch(
      /10:00\sAM UTC/,
    );
    expect(formatAppointmentForClient(start, 'en', 'Not/AZone').appointmentTime).toMatch(
      /10:00\sAM UTC/,
    );
  });

  it('never fails on a malformed locale', () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect(formatAppointmentForClient(start, 'pt_BR', 'America/Sao_Paulo')).toEqual({
      appointmentDate: 'quarta-feira, 15 de julho de 2026',
      appointmentTime: '07:00 BRT',
    });
    expect(formatAppointmentForClient(start, 'not a locale!', 'UTC').appointmentDate).toBe(
      'Wednesday, July 15, 2026',
    );
  });
});
