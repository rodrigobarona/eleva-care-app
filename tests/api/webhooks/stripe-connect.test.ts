import { POST } from '@/app/api/webhooks/stripe-connect/route';
// Import mocked modules using ES6 syntax
import { handlePayoutFailed, handlePayoutPaid } from '@/app/api/webhooks/stripe/handlers/payout';
import { db } from '@/drizzle/db';
import { NextRequest } from 'next/server';
import Stripe from 'stripe';

// Mock Novu integration using manual mocks
jest.mock('@/app/utils/novu');
jest.mock('@/lib/integrations/novu/utils');

// Mock external dependencies
jest.mock('@/drizzle/db', () => ({
  db: {
    query: {
      UserTable: {
        findFirst: jest.fn(),
      },
      // Event dedupe: nothing processed yet.
      StripeProcessedEventTable: {
        findFirst: jest.fn().mockResolvedValue(undefined),
      },
    },
    update: jest.fn().mockReturnValue({
      set: jest.fn().mockReturnValue({
        where: jest.fn().mockResolvedValue({}),
      }),
    }),
    insert: jest.fn().mockReturnValue({
      values: jest.fn().mockReturnValue({
        onConflictDoNothing: jest.fn().mockResolvedValue(undefined),
      }),
    }),
  },
}));

jest.mock('@/server/actions/expert-setup', () => ({
  markStepCompleteForUser: jest.fn().mockResolvedValue({ success: true }),
}));

const mockClaim = jest.fn().mockResolvedValue('claim-token');
jest.mock('@/lib/payments/webhook-event-lock', () => ({
  claimStripeEvent: (...args: unknown[]) => mockClaim(...args),
  releaseStripeEvent: jest.fn(),
}));

jest.mock('@/app/api/webhooks/stripe/handlers/payout', () => ({
  handlePayoutPaid: jest.fn().mockResolvedValue({}),
  handlePayoutFailed: jest.fn().mockResolvedValue({}),
}));

jest.mock('stripe', () => {
  return jest.fn().mockImplementation(() => ({
    webhooks: {
      constructEvent: jest.fn(),
    },
  }));
});

describe('Stripe Connect Webhook Handler', () => {
  let mockRequest: NextRequest;
  let mockStripeConstructEvent: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();

    // Set up environment variables
    process.env.STRIPE_CONNECT_WEBHOOK_SECRET = 'test-webhook-secret';
    process.env.STRIPE_SECRET_KEY = 'test-stripe-key';

    // Setup mock request
    mockRequest = {
      text: jest.fn().mockResolvedValue('{"type":"account.updated"}'),
      headers: {
        get: jest.fn().mockReturnValue('test-stripe-signature'),
      },
    } as any;

    // Setup Stripe webhook constructor mock
    mockStripeConstructEvent = jest.fn();
    (Stripe as any).mockImplementation(() => ({
      webhooks: {
        constructEvent: mockStripeConstructEvent,
      },
    }));
  });

  afterEach(() => {
    delete process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
    delete process.env.STRIPE_SECRET_KEY;
  });

  describe('POST - Request Validation', () => {
    it('should return 500 when STRIPE_CONNECT_WEBHOOK_SECRET is missing', async () => {
      delete process.env.STRIPE_CONNECT_WEBHOOK_SECRET;

      const response = await POST(mockRequest);
      const data = await response.json();

      expect(response.status).toBe(500);
      expect(data.error).toBe('Webhook secret not configured');
    });

    it('should return 400 when Stripe signature header is missing', async () => {
      mockRequest.headers.get = jest.fn().mockReturnValue(null);

      const response = await POST(mockRequest);
      const data = await response.json();

      expect(response.status).toBe(400);
      expect(data.error).toBe('No signature');
    });

    it('should return 400 when webhook signature verification fails', async () => {
      mockStripeConstructEvent.mockImplementation(() => {
        throw new Error('Invalid signature');
      });

      const response = await POST(mockRequest);
      const data = await response.json();

      expect(response.status).toBe(400);
      expect(data.error).toBe('Webhook signature verification failed');
    });
  });

  describe('POST - Account Events', () => {
    beforeEach(() => {
      // Setup successful webhook verification for account events
      mockStripeConstructEvent.mockReturnValue({
        type: 'account.updated',
        id: 'evt_test_123',
        data: {
          object: {
            id: 'acct_test_123',
            details_submitted: true,
            charges_enabled: true,
            payouts_enabled: true,
            metadata: {
              clerkUserId: 'user_123',
            },
          },
        },
      });
    });

    it('should process account.updated event successfully', async () => {
      const response = await POST(mockRequest);
      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data.received).toBe(true);
      expect(db.update).toHaveBeenCalled();
    });

    it('should mark Connect step complete when account is fully verified', async () => {
      const response = await POST(mockRequest);

      expect(response.status).toBe(200);
      expect(db.update).toHaveBeenCalled();
    });

    it('should tolerate duplicate account.updated deliveries', async () => {
      const firstResponse = await POST(mockRequest);
      const secondResponse = await POST(mockRequest);

      expect(firstResponse.status).toBe(200);
      expect(secondResponse.status).toBe(200);
      expect(db.update).toHaveBeenCalledTimes(2);
    });

    it('should handle account.application.deauthorized event', async () => {
      mockStripeConstructEvent.mockReturnValue({
        type: 'account.application.deauthorized',
        id: 'evt_test_123',
        account: 'acct_test_123',
        data: {
          object: {
            id: 'ca_test_123',
          },
        },
      });

      const response = await POST(mockRequest);

      expect(response.status).toBe(200);
      expect(db.update).toHaveBeenCalled();
    });

    it('should skip account.application.deauthorized when connected account cannot be resolved', async () => {
      mockStripeConstructEvent.mockReturnValue({
        type: 'account.application.deauthorized',
        id: 'evt_test_456',
        data: {
          object: {
            id: 'ca_test_456',
          },
        },
      });

      const response = await POST(mockRequest);

      expect(response.status).toBe(200);
      expect(db.update).not.toHaveBeenCalled();
    });
  });

  describe('POST - External Account Events', () => {
    it('should process account.external_account.created event successfully', async () => {
      mockStripeConstructEvent.mockReturnValue({
        type: 'account.external_account.created',
        id: 'evt_test_123',
        data: {
          object: {
            id: 'ba_test_123',
            account: 'acct_test_123',
            object: 'bank_account',
            country: 'US',
            currency: 'usd',
            last4: '6789',
            bank_name: 'Test Bank',
          },
        },
      });

      const response = await POST(mockRequest);

      expect(response.status).toBe(200);
      expect(db.update).toHaveBeenCalled();
    });

    it('should process account.external_account.deleted event successfully', async () => {
      mockStripeConstructEvent.mockReturnValue({
        type: 'account.external_account.deleted',
        id: 'evt_test_123',
        data: {
          object: {
            id: 'ba_test_123',
            account: 'acct_test_123',
            object: 'bank_account',
            deleted: true,
          },
        },
      });

      const response = await POST(mockRequest);

      expect(response.status).toBe(200);
    });
  });

  describe('POST - Payout Events', () => {
    it('should handle payout.paid event', async () => {
      mockStripeConstructEvent.mockReturnValue({
        type: 'payout.paid',
        id: 'evt_test_123',
        data: {
          object: {
            id: 'po_test_123',
            destination: 'acct_test_123',
            amount: 5000,
            currency: 'eur',
            arrival_date: Math.floor(Date.now() / 1000) + 86400,
          },
        },
      });

      const response = await POST(mockRequest);

      expect(response.status).toBe(200);
    });

    it('should handle payout.failed event and disable payouts', async () => {
      // Connect events carry the expert's account in `event.account`;
      // `payout.destination` is their bank account (ba_…).
      mockStripeConstructEvent.mockReturnValue({
        type: 'payout.failed',
        id: 'evt_test_123',
        account: 'acct_test_123',
        data: {
          object: {
            id: 'po_test_123',
            destination: 'ba_test_123',
            amount: 5000,
            currency: 'eur',
            failure_code: 'account_closed',
            failure_message: 'Bank account is closed',
          },
        },
      });

      const response = await POST(mockRequest);

      expect(response.status).toBe(200);
      expect(db.update).toHaveBeenCalled();
      expect(handlePayoutFailed).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'po_test_123' }),
        'acct_test_123',
      );
    });

    it('passes the Connect account (not the bank account) to the payout.paid handler', async () => {
      mockStripeConstructEvent.mockReturnValue({
        type: 'payout.paid',
        id: 'evt_test_456',
        account: 'acct_test_123',
        data: {
          object: { id: 'po_test_456', destination: 'ba_test_123', amount: 5000, currency: 'eur' },
        },
      });

      const response = await POST(mockRequest);

      expect(response.status).toBe(200);
      expect(handlePayoutPaid).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'po_test_456' }),
        'acct_test_123',
      );
    });
  });

  describe('POST - Duplicate events', () => {
    it('skips an event that was already processed', async () => {
      (db.query.StripeProcessedEventTable.findFirst as jest.Mock).mockResolvedValueOnce({
        eventId: 'evt_dup',
      });
      mockStripeConstructEvent.mockReturnValue({
        type: 'payout.paid',
        id: 'evt_dup',
        account: 'acct_test_123',
        data: { object: { id: 'po_dup', amount: 5000, currency: 'eur' } },
      });

      const response = await POST(mockRequest);

      expect(response.status).toBe(200);
      expect(handlePayoutPaid).not.toHaveBeenCalled();
    });
  });

  describe('POST - Concurrent deliveries', () => {
    it('asks Stripe to retry (409) while the same event is being processed', async () => {
      mockClaim.mockResolvedValueOnce(null);
      mockStripeConstructEvent.mockReturnValue({
        type: 'payout.paid',
        id: 'evt_busy',
        account: 'acct_test_123',
        data: { object: { id: 'po_busy', amount: 5000, currency: 'eur' } },
      });

      const response = await POST(mockRequest);

      expect(response.status).toBe(409);
      expect(handlePayoutPaid).not.toHaveBeenCalled();
    });
  });

  describe('POST - Unsupported Events', () => {
    it('should skip unsupported event types', async () => {
      mockStripeConstructEvent.mockReturnValue({
        type: 'payment_intent.succeeded',
        id: 'evt_test_123',
        data: {
          object: {
            id: 'pi_test_123',
          },
        },
      });

      const response = await POST(mockRequest);

      expect(response.status).toBe(200);
    });
  });

  describe('POST - Error Handling', () => {
    beforeEach(() => {
      mockStripeConstructEvent.mockReturnValue({
        type: 'account.updated',
        id: 'evt_test_123',
        data: {
          object: {
            id: 'acct_test_123',
            metadata: {
              clerkUserId: 'user_123',
            },
          },
        },
      });
    });

    it('should handle database errors gracefully', async () => {
      (db.update as jest.Mock).mockImplementation(() => {
        throw new Error('Database connection failed');
      });

      const response = await POST(mockRequest);

      expect(response.status).toBe(500);
    });
  });

  describe('Edge Cases', () => {
    it('should handle partial account verification states', async () => {
      mockStripeConstructEvent.mockReturnValue({
        type: 'account.updated',
        id: 'evt_test_123',
        data: {
          object: {
            id: 'acct_test_123',
            details_submitted: true,
            charges_enabled: false, // Not fully enabled
            payouts_enabled: false, // Not fully enabled
            metadata: {
              clerkUserId: 'user_123',
            },
          },
        },
      });

      // Reset the db.update mock to not throw an error for this test
      (db.update as jest.Mock).mockReturnValue({
        set: jest.fn().mockReturnValue({
          where: jest.fn().mockResolvedValue({}),
        }),
      });

      const response = await POST(mockRequest);

      expect(response.status).toBe(200);
      expect(db.update).toHaveBeenCalled();
    });

    it('should handle card external accounts', async () => {
      mockStripeConstructEvent.mockReturnValue({
        type: 'account.external_account.created',
        id: 'evt_test_123',
        data: {
          object: {
            id: 'card_test_123',
            account: 'acct_test_123',
            object: 'card',
            brand: 'visa',
            last4: '4242',
            exp_month: 12,
            exp_year: 2025,
          },
        },
      });

      const response = await POST(mockRequest);

      expect(response.status).toBe(200);
    });
  });
});
