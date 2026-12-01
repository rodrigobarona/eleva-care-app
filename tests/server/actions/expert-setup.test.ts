import {
  checkExpertSetupStatus,
  markStepComplete,
  markStepCompleteNoRevalidate,
  updateSetupStepStatus,
} from '@/server/actions/expert-setup';
import { isExpertSetupStep, withSetupStep } from '@/server/expert-setup-steps';

const currentUserMock = jest.fn();
const authMock = jest.fn();
const updateUserMock = jest.fn();
const getCachedUserByIdMock = jest.fn();
const revalidatePathMock = jest.fn();
const findFirstMock = jest.fn();

// Global `jest` so SWC hoists these above the imports; factories call the
// mocks lazily.
jest.mock('@clerk/nextjs/server', () => ({
  auth: (...args: unknown[]) => authMock(...args),
  currentUser: (...args: unknown[]) => currentUserMock(...args),
  clerkClient: async () => ({
    users: {
      updateUser: (...args: unknown[]) => updateUserMock(...args),
      getUser: (...args: unknown[]) => currentUserMock(...args),
    },
  }),
}));

jest.mock('@/lib/cache/clerk-cache', () => ({
  getCachedUserById: (...args: unknown[]) => getCachedUserByIdMock(...args),
}));

jest.mock('@/lib/cache/clerk-cache-utils', () => ({
  invalidateUserCache: jest.fn(),
}));

jest.mock('@/server/expert-setup-fixes', () => ({
  fixInconsistentMetadata: jest.fn(),
}));

jest.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => revalidatePathMock(...args),
}));

jest.mock('@/drizzle/db', () => ({
  db: {
    query: {
      ProfileTable: { findFirst: (...args: unknown[]) => findFirstMock(...args) },
      UserTable: { findFirst: jest.fn() },
    },
  },
}));

jest.mock('@/drizzle/schema', () => ({
  ProfileTable: { clerkUserId: 'clerkUserId' },
  UserTable: { clerkUserId: 'clerkUserId' },
}));

const ALL_BUT_PAYMENT = {
  profile: true,
  availability: true,
  events: true,
  identity: true,
  google_account: true,
};

function expert(unsafeMetadata: Record<string, unknown> = {}) {
  return {
    id: 'user_1',
    publicMetadata: { role: 'community_expert' },
    unsafeMetadata,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  authMock.mockResolvedValue({ userId: 'user_1' });
  updateUserMock.mockResolvedValue({});
  findFirstMock.mockResolvedValue({ published: false });
});

describe('isExpertSetupStep', () => {
  it('accepts only known steps', () => {
    expect(isExpertSetupStep('payment')).toBe(true);
    expect(isExpertSetupStep('setupComplete')).toBe(false);
    expect(isExpertSetupStep('__proto__')).toBe(false);
    expect(isExpertSetupStep(undefined)).toBe(false);
  });
});

describe('withSetupStep', () => {
  it('sets the step and keeps setupComplete in sync, keeping other metadata', () => {
    const { expertSetup, unsafeMetadata } = withSetupStep(
      { expertSetup: ALL_BUT_PAYMENT, passwordLastUpdated: 'x' },
      'payment',
      true,
    );
    expect(expertSetup.payment).toBe(true);
    expect(unsafeMetadata).toMatchObject({ passwordLastUpdated: 'x', setupComplete: true });
  });
});

describe('markStepComplete', () => {
  it('rejects unknown steps without touching Clerk', async () => {
    const result = await markStepComplete('setupComplete' as never);
    expect(result).toEqual({ success: false, error: 'Invalid setup step' });
    expect(currentUserMock).not.toHaveBeenCalled();
    expect(updateUserMock).not.toHaveBeenCalled();
  });

  it('reads the user once and writes the step and the flag in one update', async () => {
    currentUserMock.mockResolvedValue(
      expert({ expertSetup: ALL_BUT_PAYMENT, setupComplete: false, other: 1 }),
    );

    const result = await markStepComplete('payment');

    expect(result.success).toBe(true);
    expect(currentUserMock).toHaveBeenCalledTimes(1);
    expect(updateUserMock).toHaveBeenCalledTimes(1);
    expect(updateUserMock).toHaveBeenCalledWith('user_1', {
      unsafeMetadata: {
        expertSetup: { ...ALL_BUT_PAYMENT, payment: true },
        setupComplete: true,
        other: 1,
      },
    });
    expect(revalidatePathMock).toHaveBeenCalledWith('/setup');
    expect(revalidatePathMock).not.toHaveBeenCalledWith('/(private)/layout');
  });

  it('does not write when the step is already complete and the flag in sync', async () => {
    currentUserMock.mockResolvedValue(
      expert({ expertSetup: { profile: true }, setupComplete: false }),
    );

    const result = await markStepCompleteNoRevalidate('profile');

    expect(result.success).toBe(true);
    expect(updateUserMock).not.toHaveBeenCalled();
  });

  it('refuses users who are not experts', async () => {
    currentUserMock.mockResolvedValue({ ...expert(), publicMetadata: { role: 'user' } });

    const result = await markStepComplete('profile');

    expect(result).toEqual({ success: false, error: 'User is not an expert' });
    expect(updateUserMock).not.toHaveBeenCalled();
  });
});

describe('updateSetupStepStatus', () => {
  it('rejects unknown steps', async () => {
    const result = await updateSetupStepStatus('isAdmin', true);
    expect(result).toEqual({ success: false, error: 'Invalid setup step' });
    expect(updateUserMock).not.toHaveBeenCalled();
  });

  it('sets a known step', async () => {
    currentUserMock.mockResolvedValue(expert({ expertSetup: { identity: true } }));

    const result = await updateSetupStepStatus('identity', false);

    expect(result).toEqual({ success: true, stepId: 'identity', completed: false });
    expect(updateUserMock).toHaveBeenCalledWith('user_1', {
      unsafeMetadata: { expertSetup: { identity: false }, setupComplete: false },
    });
  });
});

describe('checkExpertSetupStatus', () => {
  it('reads the cached user and the published flag', async () => {
    getCachedUserByIdMock.mockResolvedValue(
      expert({ expertSetup: ALL_BUT_PAYMENT, setupComplete: false }),
    );
    findFirstMock.mockResolvedValue({ published: true });

    const result = await checkExpertSetupStatus();

    expect(currentUserMock).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      success: true,
      isPublished: true,
      incompleteSteps: ['payment'],
      isSetupComplete: false,
    });
    expect(updateUserMock).not.toHaveBeenCalled();
  });
});
