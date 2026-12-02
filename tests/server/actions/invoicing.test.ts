import { getAuthorizedExpertId, isAdmin } from '@/lib/auth/roles.server';
import { ToconlineError } from '@/lib/integrations/toconline/config';
import {
  adminConfirmBillingProfile,
  adminSyncFeeInvoices,
  saveOwnBillingProfile,
} from '@/server/actions/invoicing';
import { confirmBillingProfile, saveBillingProfile } from '@/server/invoicing/billing-profiles';
import { runFeeInvoiceImport } from '@/server/invoicing/import';
import { auth } from '@clerk/nextjs/server';

jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }));
jest.mock('@/lib/auth/roles.server', () => ({
  getAuthorizedExpertId: jest.fn(),
  isAdmin: jest.fn(),
}));
jest.mock('@/server/invoicing/billing-profiles', () => ({
  saveBillingProfile: jest.fn(),
  confirmBillingProfile: jest.fn(),
}));
jest.mock('@/server/invoicing/import', () => ({ runFeeInvoiceImport: jest.fn() }));

const authMock = auth as unknown as jest.Mock;
const expertId = getAuthorizedExpertId as jest.MockedFunction<typeof getAuthorizedExpertId>;
const isAdminMock = isAdmin as jest.MockedFunction<typeof isAdmin>;
const save = saveBillingProfile as jest.MockedFunction<typeof saveBillingProfile>;
const confirm = confirmBillingProfile as jest.MockedFunction<typeof confirmBillingProfile>;
const runImport = runFeeInvoiceImport as jest.MockedFunction<typeof runFeeInvoiceImport>;

const details = {
  legalName: 'Ana Silva',
  taxId: '123 456 789',
  addressLine: 'Rua das Flores 10',
  postcode: '1000-001',
  city: 'Lisboa',
  country: 'PT',
  invoiceEmail: 'Ana@Example.com',
};
const seenAt = '2026-12-02T10:00:00.000Z';

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  expertId.mockResolvedValue('user_expert');
  authMock.mockResolvedValue({ userId: 'user_admin' });
  isAdminMock.mockResolvedValue(true);
});

describe('saveOwnBillingProfile', () => {
  it('saves the signed-in expert’s details, normalized', async () => {
    save.mockResolvedValue({ status: 'pending' } as Awaited<ReturnType<typeof saveBillingProfile>>);
    await expect(saveOwnBillingProfile(details)).resolves.toEqual({ ok: true, status: 'pending' });
    expect(save).toHaveBeenCalledWith('user_expert', {
      ...details,
      taxId: '123456789',
      invoiceEmail: 'ana@example.com',
    });
  });

  it('refuses anyone who is not an expert, and never trusts an id from the form', async () => {
    expertId.mockResolvedValue(null);
    await expect(
      saveOwnBillingProfile({ ...details, clerkUserId: 'user_victim' }),
    ).resolves.toEqual({ ok: false, error: 'notAuthorized' });
    expect(save).not.toHaveBeenCalled();
  });

  it('refuses invalid details and reports a failed save', async () => {
    await expect(saveOwnBillingProfile({ ...details, taxId: '123456780' })).resolves.toEqual({
      ok: false,
      error: 'invalid',
    });
    await expect(saveOwnBillingProfile(null)).resolves.toEqual({ ok: false, error: 'invalid' });
    expect(save).not.toHaveBeenCalled();

    save.mockRejectedValue(new Error('database down'));
    await expect(saveOwnBillingProfile(details)).resolves.toEqual({ ok: false, error: 'failed' });
  });
});

describe('adminConfirmBillingProfile', () => {
  it('confirms as the signed-in admin, for the version they saw', async () => {
    confirm.mockResolvedValue('confirmed');
    await expect(
      adminConfirmBillingProfile({ clerkUserId: 'user_expert', seenAt }),
    ).resolves.toEqual({ ok: true });
    expect(confirm).toHaveBeenCalledWith('user_expert', 'user_admin', new Date(seenAt));
  });

  it('refuses non-admins and signed-out callers', async () => {
    isAdminMock.mockResolvedValue(false);
    await expect(
      adminConfirmBillingProfile({ clerkUserId: 'user_expert', seenAt }),
    ).resolves.toEqual({ ok: false, error: 'notAuthorized' });

    isAdminMock.mockResolvedValue(true);
    authMock.mockResolvedValue({ userId: null });
    await expect(
      adminConfirmBillingProfile({ clerkUserId: 'user_expert', seenAt }),
    ).resolves.toEqual({ ok: false, error: 'notAuthorized' });
    expect(confirm).not.toHaveBeenCalled();
  });

  it('passes on why nothing was confirmed', async () => {
    confirm.mockResolvedValue('changed');
    await expect(
      adminConfirmBillingProfile({ clerkUserId: 'user_expert', seenAt }),
    ).resolves.toEqual({ ok: false, error: 'changed' });

    await expect(
      adminConfirmBillingProfile({ clerkUserId: 'user_expert', seenAt: 'yesterday' }),
    ).resolves.toEqual({ ok: false, error: 'invalid' });
  });
});

describe('adminSyncFeeInvoices', () => {
  it('reads from TOConline and reports what changed', async () => {
    runImport.mockResolvedValue({
      applied: true,
      found: 91,
      added: 1,
      removed: 0,
      forSessions: 89,
      forPacks: 2,
      unlinked: ['FT ELEVA/91'],
      skipped: [],
      warnings: [],
      profilesAdded: 0,
    });
    await expect(adminSyncFeeInvoices()).resolves.toEqual({
      ok: true,
      found: 91,
      added: 1,
      unlinked: 1,
      profilesAdded: 0,
    });
    expect(runImport).toHaveBeenCalledWith({ apply: true });
  });

  it('refuses non-admins', async () => {
    isAdminMock.mockResolvedValue(false);
    await expect(adminSyncFeeInvoices()).resolves.toEqual({ ok: false, error: 'notAuthorized' });
    expect(runImport).not.toHaveBeenCalled();
  });

  it('names the TOConline problem, or a general failure', async () => {
    runImport.mockRejectedValue(new ToconlineError('rate_limited', 'slow down', 429));
    await expect(adminSyncFeeInvoices()).resolves.toEqual({ ok: false, error: 'rate_limited' });

    runImport.mockRejectedValue(new Error('database down'));
    await expect(adminSyncFeeInvoices()).resolves.toEqual({ ok: false, error: 'failed' });
  });
});
