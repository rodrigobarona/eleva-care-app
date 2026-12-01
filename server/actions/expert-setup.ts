'use server';

import { db } from '@/drizzle/db';
import { ProfileTable, UserTable } from '@/drizzle/schema';
import { getCachedUserById } from '@/lib/cache/clerk-cache';
import { invalidateUserCache } from '@/lib/cache/clerk-cache-utils';
import { fixInconsistentMetadata } from '@/server/expert-setup-fixes';
import {
  areAllStepsCompleted,
  type ExpertSetupStep,
  getIncompleteSetupSteps,
  hasExpertRole,
  isExpertSetupStep,
  revalidateSetupPaths,
  updateSetupCompleteFlag,
  updateSetupStepForUser,
  withSetupStep,
} from '@/server/expert-setup-steps';
import { auth, clerkClient, currentUser } from '@clerk/nextjs/server';
import { eq } from 'drizzle-orm';

export type { ExpertSetupStep } from '@/server/expert-setup-steps';

// Action result type for consistent return patterns
type ActionResult<T = void> = {
  success: boolean;
  error?: string;
  data?: T;
};

const INVALID_STEP = 'Invalid setup step';

/**
 * Sets one step for the signed-in expert. One fresh Clerk read (not the
 * cache: `unsafeMetadata` is written back as a whole, so a stale copy could
 * undo other changes) and at most one write, which also keeps
 * `setupComplete` in sync.
 */
async function setStepForSignedInExpert(
  step: ExpertSetupStep,
  completed: boolean,
  { requireExpert }: { requireExpert: boolean },
) {
  const user = await currentUser();
  if (!user) {
    return { success: false as const, error: 'User not authenticated' };
  }

  if (requireExpert && !hasExpertRole(user)) {
    return { success: false as const, error: 'User is not an expert' };
  }

  const currentSetup = (user.unsafeMetadata?.expertSetup as Record<string, boolean>) || {};
  const flagInSync = user.unsafeMetadata?.setupComplete === areAllStepsCompleted(currentSetup);

  // Already at the wanted status (and the flag in sync): nothing to write
  if (currentSetup[step] === completed && flagInSync) {
    return { success: true as const, setupStatus: currentSetup };
  }

  const { expertSetup, unsafeMetadata } = withSetupStep(user.unsafeMetadata, step, completed);
  const clerk = await clerkClient();
  await clerk.users.updateUser(user.id, { unsafeMetadata });

  // Invalidate cache after updating user metadata
  await invalidateUserCache(user.id);

  return { success: true as const, setupStatus: expertSetup };
}

/**
 * Marks a step as complete in the expert setup process without revalidating
 * any page.
 *
 * @param step The setup step to mark as complete
 * @returns Object containing success status and updated setup status
 */
export async function markStepCompleteNoRevalidate(step: ExpertSetupStep) {
  if (!isExpertSetupStep(step)) {
    return { success: false, error: INVALID_STEP };
  }

  try {
    return await setStepForSignedInExpert(step, true, { requireExpert: true });
  } catch (error) {
    console.error('Failed to mark step complete:', error);
    return {
      success: false,
      error: 'Failed to mark step as complete',
    };
  }
}

/**
 * Marks a step as complete in the expert setup process and refreshes the
 * pages that show setup progress.
 *
 * @param step The setup step to mark as complete
 * @returns Object containing success status and updated setup status
 */
export async function markStepComplete(step: ExpertSetupStep) {
  const result = await markStepCompleteNoRevalidate(step);

  if (result.success) {
    revalidateSetupPaths();
  }

  return result;
}

/**
 * Checks the current status of the expert setup process by verifying database records
 *
 * @returns Object containing the current setup status
 */
export async function checkExpertSetupStatus() {
  try {
    const { userId } = await auth();
    if (!userId) {
      return {
        success: false,
        error: 'User not authenticated',
      };
    }

    // The user (Redis-cached; every setup write invalidates it) and the
    // published status from the database (single source of truth), together.
    const [user, profile] = await Promise.all([
      getCachedUserById(userId),
      db.query.ProfileTable.findFirst({
        where: eq(ProfileTable.clerkUserId, userId),
        columns: {
          published: true,
        },
      }),
    ]);
    if (!user) {
      return {
        success: false,
        error: 'User not authenticated',
      };
    }

    // Get the setup status from metadata
    const setupStatus = (user.unsafeMetadata?.expertSetup as Record<string, boolean>) || {};
    const isPublished = profile?.published ?? false;

    // Check if the setupComplete flag is out of sync and update if needed
    const isSetupComplete = user.unsafeMetadata?.setupComplete === true;
    const allStepsComplete = areAllStepsCompleted(setupStatus);

    if (isSetupComplete !== allStepsComplete) {
      await updateSetupCompleteFlag(userId, setupStatus);
    }

    // Fix any inconsistencies in the metadata
    await fixInconsistentMetadata(userId);

    return {
      success: true,
      setupStatus,
      incompleteSteps: getIncompleteSetupSteps(setupStatus),
      isPublished,
      isSetupComplete: isSetupComplete || allStepsComplete,
      revalidatePath: '/setup',
    };
  } catch (error) {
    console.error('Error checking expert setup status:', error);
    return {
      success: false,
      error: 'Failed to check expert setup status',
    };
  }
}

/**
 * Updates the status of a single setup step
 *
 * @param stepId The ID of the step to update
 * @param completed Whether the step is complete or not
 * @returns Object containing success status and updated setup status
 */
export async function updateSetupStepStatus(stepId: string, completed: boolean) {
  if (!isExpertSetupStep(stepId)) {
    return { success: false, error: INVALID_STEP };
  }

  try {
    const result = await setStepForSignedInExpert(stepId, completed === true, {
      requireExpert: false,
    });
    if (!result.success) return result;

    revalidateSetupPaths();

    return {
      success: true,
      stepId,
      completed: completed === true,
    };
  } catch (error) {
    console.error(`Error updating setup step ${stepId}:`, error);
    return {
      success: false,
      error: `Failed to update setup step ${stepId}`,
    };
  }
}

/**
 * Update the setup flow to ensure proper sequence of Identity before Connect
 */
export async function checkSetupSequence() {
  try {
    const { userId } = await auth();
    const user = userId ? await getCachedUserById(userId) : null;
    if (!user) {
      return {
        success: false,
        error: 'User not authenticated',
      };
    }

    // Check if user has an expert role
    const isExpert = hasExpertRole(user);
    if (!isExpert) {
      return {
        success: false,
        error: 'User is not an expert',
      };
    }

    // Get the DB user for more detailed info
    const dbUser = await db.query.UserTable.findFirst({
      where: eq(UserTable.clerkUserId, user.id),
    });

    if (!dbUser) {
      return {
        success: false,
        error: 'User not found in database',
      };
    }

    // Get current setup status
    const setupStatus = (user.unsafeMetadata?.expertSetup as Record<string, boolean>) || {};

    // Check identity verification status
    const identityVerified = dbUser.stripeIdentityVerified;

    // Check Connect account status
    const connectAccountId = dbUser.stripeConnectAccountId;
    const connectDetailsSubmitted = dbUser.stripeConnectDetailsSubmitted;

    return {
      success: true,
      setupStatus,
      identity: {
        verified: identityVerified,
        status: dbUser.stripeIdentityVerificationStatus,
        verificationId: dbUser.stripeIdentityVerificationId,
      },
      connect: {
        accountId: connectAccountId,
        detailsSubmitted: connectDetailsSubmitted,
        payoutsEnabled: dbUser.stripeConnectPayoutsEnabled,
        chargesEnabled: dbUser.stripeConnectChargesEnabled,
      },
      nextStep: !identityVerified
        ? 'identity'
        : !connectAccountId || !connectDetailsSubmitted
          ? 'connect'
          : null,
    };
  } catch (error) {
    console.error('Error checking setup sequence:', error);
    return {
      success: false,
      error: 'Failed to check setup sequence',
    };
  }
}

/**
 * Marks the Google account connection step as complete or incomplete for the current authenticated expert user after verifying Google account status.
 *
 * Returns a success result if the user is authenticated, has an expert role, and the Google account status was properly updated.
 *
 * @returns An action result indicating success or failure, with `data` set to `true` if the step was updated.
 */
export async function handleGoogleAccountConnection(): Promise<ActionResult<boolean>> {
  try {
    const { userId } = await auth();
    if (!userId) {
      return {
        success: false,
        error: 'User not authenticated',
      };
    }

    console.log(`🔍 Checking Google account connection for user ${userId}`);

    // Get the current user to check for external accounts and roles using cached lookup
    const clerk = await clerkClient();
    const user = await getCachedUserById(userId);

    if (!user) {
      return {
        success: false,
        error: 'User not found',
      };
    }

    // Check if user has an expert role first
    const isExpert = hasExpertRole(user);
    if (!isExpert) {
      console.log(`ℹ️ User ${userId} is not an expert, skipping expert setup metadata update`);
      return {
        success: false,
        error: 'User is not an expert',
      };
    }

    // Check if user has a verified Google external account
    const hasVerifiedGoogleAccount = user.externalAccounts.some(
      (account) => account.provider === 'google' && account.verification?.status === 'verified',
    );

    console.log(
      `🔍 User ${userId} has ${hasVerifiedGoogleAccount ? 'a' : 'no'} verified Google account`,
    );

    // Get current metadata
    const currentMetadata = user.unsafeMetadata as {
      expertSetup?: Record<ExpertSetupStep, boolean>;
    };

    // Only update if the status has changed
    if (currentMetadata?.expertSetup?.google_account !== hasVerifiedGoogleAccount) {
      // The step and the setupComplete flag in one update
      const { unsafeMetadata } = withSetupStep(
        user.unsafeMetadata,
        'google_account',
        hasVerifiedGoogleAccount,
      );
      await clerk.users.updateUser(userId, { unsafeMetadata });

      // Invalidate cache after updating user metadata
      await invalidateUserCache(userId);

      console.log(
        `✅ Updated Google account connection status to ${hasVerifiedGoogleAccount} for expert user ${userId}`,
      );
    } else {
      console.log(`ℹ️ Google account status already up to date for user ${userId}`);
    }

    return {
      success: true,
      data: true,
    };
  } catch (error) {
    console.error('Error handling Google account connection:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to update Google account status',
    };
  }
}

/**
 * Manually syncs the Google account connection status for the current authenticated expert user.
 * This can be called from the frontend as a fallback when webhooks might not trigger properly.
 *
 * @returns An action result indicating success or failure
 */
export async function syncGoogleAccountConnectionStatus(): Promise<ActionResult<boolean>> {
  try {
    const user = await currentUser();
    if (!user) {
      return {
        success: false,
        error: 'User not authenticated',
      };
    }

    console.log(`🔍 Manually syncing Google account connection for user ${user.id}`);

    // Check if user has an expert role first
    const isExpert = hasExpertRole(user);
    if (!isExpert) {
      console.log(`ℹ️ User ${user.id} is not an expert, skipping expert setup metadata update`);
      return {
        success: false,
        error: 'User is not an expert',
      };
    }

    // Check if user has a verified Google external account
    const hasVerifiedGoogleAccount = user.externalAccounts.some(
      (account) => account.provider === 'google' && account.verification?.status === 'verified',
    );

    console.log(
      `🔍 User ${user.id} has ${hasVerifiedGoogleAccount ? 'a' : 'no'} verified Google account`,
    );

    // Get current expert setup data
    const currentSetup = (user.unsafeMetadata?.expertSetup as Record<string, boolean>) || {};
    const currentGoogleStatus = currentSetup.google_account === true;

    // Only update if the status has changed
    if (currentGoogleStatus !== hasVerifiedGoogleAccount) {
      console.log(
        `📝 Updating Google account connection status from ${currentGoogleStatus} to ${hasVerifiedGoogleAccount} for expert user ${user.id}`,
      );

      // Update the step status
      const result = await updateSetupStepForUser(
        'google_account',
        user.id,
        hasVerifiedGoogleAccount,
      );

      if (result.success) {
        console.log(
          `✅ Successfully synced Google account connection status to ${hasVerifiedGoogleAccount} for expert user ${user.id}`,
        );
        return {
          success: true,
          data: hasVerifiedGoogleAccount,
        };
      } else {
        console.error(`❌ Failed to sync Google account status for user ${user.id}:`, result.error);
        return {
          success: false,
          error: result.error,
        };
      }
    } else {
      console.log(`ℹ️ Google account status already up to date for user ${user.id}`);
      return {
        success: true,
        data: hasVerifiedGoogleAccount,
      };
    }
  } catch (error) {
    console.error('Error syncing Google account connection status:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to sync Google account status',
    };
  }
}
