import { getBillingData } from '@/server/billing';

/**
 * getBillingData backs the billing page and GET /api/user/billing: user sync
 * first, then the Stripe customer and Connect status in parallel, with Stripe
 * read failures returned as null instead of failing the page.
 */

const mockCustomersRetrieve = jest.fn();
const mockGetConnectStatus = jest.fn();
jest.mock('@/lib/integrations/stripe', () => ({
  stripe: { customers: { retrieve: (id: string) => mockCustomersRetrieve(id) } },
  getStripeConnectAccountStatus: (id: string) => mockGetConnectStatus(id),
}));

const mockEnsureSync = jest.fn();
jest.mock('@/server/actions/user-sync', () => ({
  ensureFullUserSynchronization: (id: string) => mockEnsureSync(id),
}));

const mockGetCachedUser = jest.fn();
jest.mock('@/lib/cache/clerk-cache', () => ({
  getCachedUserById: (id: string) => mockGetCachedUser(id),
}));

const dbUser = {
  id: 'user_db_1',
  email: 'db@example.com',
  country: 'ES',
  stripeCustomerId: 'cus_1',
  stripeConnectAccountId: 'acct_1',
  stripeIdentityVerified: true,
};

const status = { detailsSubmitted: true, chargesEnabled: true, payoutsEnabled: false };

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockEnsureSync.mockResolvedValue({ ...dbUser });
  mockGetCachedUser.mockResolvedValue({
    primaryEmailAddressId: 'em_2',
    emailAddresses: [
      { id: 'em_1', emailAddress: 'old@example.com' },
      { id: 'em_2', emailAddress: 'primary@example.com' },
    ],
  });
  mockGetConnectStatus.mockResolvedValue(status);
  mockCustomersRetrieve.mockResolvedValue({
    id: 'cus_1',
    email: 'primary@example.com',
    invoice_settings: { default_payment_method: 'pm_1' },
  });
});

describe('getBillingData', () => {
  it('returns the user, primary email, country and Connect status without the customer by default', async () => {
    const data = await getBillingData('clerk_1');

    expect(mockEnsureSync).toHaveBeenCalledWith('clerk_1');
    expect(mockCustomersRetrieve).not.toHaveBeenCalled();
    expect(mockGetConnectStatus).toHaveBeenCalledWith('acct_1');
    expect(data).toEqual({
      user: {
        id: 'user_db_1',
        stripeConnectAccountId: 'acct_1',
        stripeIdentityVerified: true,
        email: 'primary@example.com',
        country: 'ES',
      },
      customer: null,
      accountStatus: status,
    });
  });

  it('loads the Stripe customer when asked (API route)', async () => {
    const data = await getBillingData('clerk_1', { includeCustomer: true });

    expect(mockCustomersRetrieve).toHaveBeenCalledWith('cus_1');
    expect(data?.customer).toEqual({
      id: 'cus_1',
      defaultPaymentMethod: 'pm_1',
      email: 'primary@example.com',
    });
  });

  it('returns null when the user cannot be synchronized', async () => {
    mockEnsureSync.mockResolvedValue(null);

    await expect(getBillingData('clerk_1')).resolves.toBeNull();
    expect(mockGetConnectStatus).not.toHaveBeenCalled();
  });

  it('skips Stripe without a Connect account and falls back to PT and the database email', async () => {
    mockEnsureSync.mockResolvedValue({ ...dbUser, stripeConnectAccountId: null, country: null });
    mockGetCachedUser.mockResolvedValue(null);

    const data = await getBillingData('clerk_1');

    expect(mockGetConnectStatus).not.toHaveBeenCalled();
    expect(data?.accountStatus).toBeNull();
    expect(data?.user.country).toBe('PT');
    expect(data?.user.email).toBe('db@example.com');
  });

  it('returns null parts instead of failing when Stripe reads fail', async () => {
    mockGetConnectStatus.mockRejectedValue(new Error('stripe down'));
    mockCustomersRetrieve.mockRejectedValue(new Error('stripe down'));

    const data = await getBillingData('clerk_1', { includeCustomer: true });

    expect(data?.accountStatus).toBeNull();
    expect(data?.customer).toBeNull();
  });

  it('treats a deleted Stripe customer as no customer', async () => {
    mockCustomersRetrieve.mockResolvedValue({ id: 'cus_1', deleted: true });

    const data = await getBillingData('clerk_1', { includeCustomer: true });

    expect(data?.customer).toBeNull();
  });
});
