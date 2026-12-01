// Import the function we're testing after all mocks are set up
import { toggleProfilePublication } from '@/server/actions/expert-profile';

/**
 * Tests for expert-profile.ts
 * Demonstrates proper mocking of complex server dependencies
 */

const ALL_STEPS_DONE = {
  profile: true,
  availability: true,
  events: true,
  identity: true,
  payment: true,
  google_account: true,
};

function expertUser(
  expertSetup: Record<string, boolean> = ALL_STEPS_DONE,
  role = 'community_expert',
) {
  return {
    id: 'test-user-id',
    firstName: 'Test',
    lastName: 'Expert',
    publicMetadata: { role },
    unsafeMetadata: { expertSetup },
  };
}

// Create reusable mocks
const authMock = jest.fn(() => Promise.resolve({ userId: 'test-user-id' }));
const getCachedUserByIdMock = jest.fn((_userId: string) =>
  Promise.resolve(expertUser() as ReturnType<typeof expertUser> | null),
);
const findFirstMock = jest.fn();
const revalidatePathMock = jest.fn();

// Mock all dependencies before importing the function to test
jest.mock('@clerk/nextjs/server', () => ({
  auth: jest.fn().mockImplementation((...args: Parameters<typeof authMock>) => authMock(...args)),
}));

// The one Clerk lookup (role, setup steps, audit name)
jest.mock('@/lib/cache/clerk-cache', () => ({
  getCachedUserById: (userId: string) => getCachedUserByIdMock(userId),
}));

// DB operations with chainable update mocks
const updateSetMock = jest.fn();
const updateWhereMock = jest.fn();
const updateChain: { set: jest.Mock; where: jest.Mock } = {
  set: jest.fn().mockImplementation((...args: Parameters<typeof updateSetMock>) => {
    updateSetMock(...args);
    return updateChain;
  }),
  where: jest.fn().mockImplementation((...args: Parameters<typeof updateWhereMock>) => {
    updateWhereMock(...args);
    return updateChain;
  }),
};

jest.mock('@/drizzle/db', () => {
  return {
    db: {
      query: {
        ProfileTable: {
          findFirst: jest
            .fn()
            .mockImplementation((...args: Parameters<typeof findFirstMock>) =>
              findFirstMock(...args),
            ),
        },
      },
      update: () => updateChain,
    },
  };
});

jest.mock('next/cache', () => ({
  revalidatePath: jest
    .fn()
    .mockImplementation((...args: Parameters<typeof revalidatePathMock>) =>
      revalidatePathMock(...args),
    ),
  revalidateTag: jest.fn(),
  updateTag: jest.fn(),
}));

// Mock drizzle-orm
jest.mock('drizzle-orm', () => ({
  eq: (field: any, value: any) => value,
  relations: () => ({}),
}));

// Mock schema
jest.mock('@/drizzle/schema', () => ({
  ProfileTable: {
    clerkUserId: 'clerkUserId',
  },
}));

describe('toggleProfilePublication', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    // Set default mock behavior
    authMock.mockResolvedValue({ userId: 'test-user-id' });
    getCachedUserByIdMock.mockResolvedValue(expertUser());
    findFirstMock.mockResolvedValue({
      id: 1,
      clerkUserId: 'test-user-id',
      published: false, // Default to unpublished
    });
  });

  it('can be imported', () => {
    expect(typeof toggleProfilePublication).toBe('function');
  });

  it('should publish a profile when it is unpublished', async () => {
    // Act
    const result = await toggleProfilePublication();

    // Assert
    expect(result).toEqual({
      success: true,
      message: 'Profile published successfully',
      isPublished: true,
    });

    // Verify the DB operations - when publishing for the first time,
    // it should also record practitioner agreement acceptance
    expect(updateSetMock).toHaveBeenCalledWith(
      expect.objectContaining({
        published: true,
        practitionerAgreementAcceptedAt: expect.any(Date),
        practitionerAgreementVersion: expect.any(String),
        practitionerAgreementIpAddress: expect.any(String),
      }),
    );
    expect(revalidatePathMock).toHaveBeenCalledTimes(6); // Revalidates multiple paths
  });

  it('should only record agreement data on first publish', async () => {
    // Arrange - profile that already accepted the agreement
    findFirstMock.mockResolvedValue({
      id: 1,
      clerkUserId: 'test-user-id',
      published: false,
      practitionerAgreementAcceptedAt: new Date('2025-01-01'),
      practitionerAgreementVersion: '1.0',
      practitionerAgreementIpAddress: '1.2.3.4',
    });

    // Act
    const result = await toggleProfilePublication();

    // Assert
    expect(result).toEqual({
      success: true,
      message: 'Profile published successfully',
      isPublished: true,
    });

    // Verify the DB operations - should NOT update agreement fields
    expect(updateSetMock).toHaveBeenCalledWith({
      published: true,
    });
    expect(revalidatePathMock).toHaveBeenCalledTimes(6);
  });

  it('should unpublish a profile when it is published', async () => {
    // Arrange - set up mock for a published profile
    findFirstMock.mockResolvedValue({
      id: 1,
      clerkUserId: 'test-user-id',
      published: true, // Already published
    });

    // Act
    const result = await toggleProfilePublication();

    // Assert
    expect(result).toEqual({
      success: true,
      message: 'Profile unpublished',
      isPublished: false,
    });

    // Verify the DB operations
    expect(updateSetMock).toHaveBeenCalledWith({ published: false });
  });

  it('should return error if user is not authenticated', async () => {
    // Arrange - mock unauthenticated user
    authMock.mockResolvedValueOnce({ userId: null as any });

    // Act
    const result = await toggleProfilePublication();

    // Assert
    expect(result).toEqual({
      success: false,
      message: 'Not authenticated',
      isPublished: false,
      error: 'not_authenticated',
    });

    // Verify no DB operations
    expect(findFirstMock).not.toHaveBeenCalled();
    expect(updateSetMock).not.toHaveBeenCalled();
  });

  it('should return error if user is not an expert', async () => {
    // Arrange - mock non-expert user
    getCachedUserByIdMock.mockResolvedValue(expertUser(ALL_STEPS_DONE, 'user'));

    // Act
    const result = await toggleProfilePublication();

    // Assert
    expect(result).toEqual({
      success: false,
      message: 'Not authorized',
      isPublished: false,
      error: 'not_authorized',
    });

    // Verify no DB operations
    expect(findFirstMock).not.toHaveBeenCalled();
    expect(updateSetMock).not.toHaveBeenCalled();
  });

  it('should return error if profile not found', async () => {
    // Arrange - mock profile not found
    findFirstMock.mockResolvedValue(null);

    // Act
    const result = await toggleProfilePublication();

    // Assert
    expect(result).toEqual({
      success: false,
      message: 'Profile not found',
      isPublished: false,
      error: 'profile_not_found',
    });

    // Verify no update operations
    expect(updateSetMock).not.toHaveBeenCalled();
  });

  it('should return error if expert setup is incomplete', async () => {
    // Arrange - mock incomplete setup
    getCachedUserByIdMock.mockResolvedValue(
      expertUser({
        profile: true,
        availability: false, // Not complete
        events: true,
        identity: true,
        // payment and google_account missing: count as incomplete
      }),
    );

    // Act
    const result = await toggleProfilePublication();

    // Assert
    expect(result).toEqual({
      success: false,
      message: 'Cannot publish profile until all setup steps are complete',
      isPublished: false,
      incompleteSteps: ['availability', 'payment', 'google_account'],
      error: 'setup_incomplete',
    });

    // Verify no update operations
    expect(updateSetMock).not.toHaveBeenCalled();
  });

  it('blocks publishing when the user lookup fails', async () => {
    getCachedUserByIdMock.mockResolvedValue(null);

    const result = await toggleProfilePublication();

    expect(result).toMatchObject({ success: false, isPublished: false });
    expect(updateSetMock).not.toHaveBeenCalled();
  });

  it('blocks publishing when the setup status is missing', async () => {
    getCachedUserByIdMock.mockResolvedValue({
      ...expertUser(),
      unsafeMetadata: {} as never,
    });

    const result = await toggleProfilePublication();

    expect(result).toMatchObject({ success: false, error: 'setup_incomplete' });
    expect(updateSetMock).not.toHaveBeenCalled();
  });

  it('looks the user up once and refreshes the setup page', async () => {
    await toggleProfilePublication();

    expect(getCachedUserByIdMock).toHaveBeenCalledTimes(1);
    expect(revalidatePathMock).toHaveBeenCalledWith('/setup');
  });

  it('should handle database errors gracefully', async () => {
    // Arrange - mock DB error
    const originalUpdate = jest.requireMock('@/drizzle/db').db.update;
    jest.requireMock('@/drizzle/db').db.update = () => {
      throw new Error('Database error');
    };

    // Use jest.spyOn instead of replacing console.error
    // This allows viewing the log but prevents it from cluttering test output
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation();

    try {
      // Act
      const result = await toggleProfilePublication();

      // Assert
      expect(result).toEqual({
        success: false,
        message: 'Failed to update profile publication status',
        isPublished: false,
        error: 'update_failed',
      });

      // Verify error is handled gracefully
      expect(revalidatePathMock).not.toHaveBeenCalled();

      // Verify the error was logged (without hiding it)
      expect(consoleSpy).toHaveBeenCalledWith(
        'Error toggling profile publication:',
        expect.any(Error),
      );
    } finally {
      // Restore original mock
      jest.requireMock('@/drizzle/db').db.update = originalUpdate;
      consoleSpy.mockRestore();
    }
  });
});
