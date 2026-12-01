import { isExpertRole } from '@/lib/auth/roles';
import { getCachedUserById } from '@/lib/cache/clerk-cache';
import { invalidateUserCache } from '@/lib/cache/clerk-cache-utils';
import { clerkClient } from '@clerk/nextjs/server';
import { revalidatePath } from 'next/cache';

/**
 * Expert setup steps for a given user, for webhooks and cron jobs.
 *
 * Deliberately NOT a `'use server'` module: these take a user ID, so as
 * server actions any visitor could mark another expert's steps. The
 * signed-in versions are the actions in `server/actions/expert-setup.ts`.
 */

export type ExpertSetupStep =
  | 'profile'
  | 'availability'
  | 'events'
  | 'identity'
  | 'payment'
  | 'google_account';

/** Every setup step, in the order the setup page shows them. */
export const EXPERT_SETUP_STEPS: readonly ExpertSetupStep[] = [
  'profile',
  'availability',
  'events',
  'google_account',
  'identity',
  'payment',
];

/** Server actions take the step from the client: accept only known steps. */
export function isExpertSetupStep(value: unknown): value is ExpertSetupStep {
  return typeof value === 'string' && (EXPERT_SETUP_STEPS as readonly string[]).includes(value);
}

/**
 * Pages that show setup progress. (`/(private)/layout` is a route group, not
 * a URL, so revalidating it did nothing.)
 */
export function revalidateSetupPaths() {
  revalidatePath('/setup');
  revalidatePath('/dashboard');
}

/**
 * The user's `unsafeMetadata` with one step set, and `setupComplete` kept in
 * sync, so both are saved in a single Clerk update (Clerk replaces
 * `unsafeMetadata` as a whole).
 */
export function withSetupStep(
  unsafeMetadata: Record<string, unknown> | undefined,
  step: ExpertSetupStep,
  completed: boolean,
) {
  const metadata = unsafeMetadata ?? {};
  const expertSetup = {
    ...((metadata.expertSetup as Record<string, boolean> | undefined) ?? {}),
    [step]: completed,
  };
  return {
    expertSetup,
    unsafeMetadata: {
      ...metadata,
      expertSetup,
      setupComplete: areAllStepsCompleted(expertSetup),
    },
  };
}

// Helper function to check if a user has an expert role
export function hasExpertRole(user: { publicMetadata?: Record<string, unknown> }): boolean {
  return isExpertRole(user.publicMetadata?.role);
}

/**
 * Checks if all setup steps are completed and updates the setupComplete flag
 *
 * @param setupStatus The current setup status object
 * @returns true if all steps are completed, false otherwise
 */
export const REQUIRED_SETUP_STEPS: readonly ExpertSetupStep[] = [
  'profile',
  'availability',
  'events',
  'identity',
  'payment',
  'google_account',
];

/** Required steps not marked complete; a missing entry counts as incomplete. */
export function getIncompleteSetupSteps(setupStatus: Record<string, boolean>): ExpertSetupStep[] {
  return REQUIRED_SETUP_STEPS.filter((step) => setupStatus[step] !== true);
}

export function areAllStepsCompleted(setupStatus: Record<string, boolean>): boolean {
  return getIncompleteSetupSteps(setupStatus).length === 0;
}

/**
 * Updates the setupComplete flag in the user's metadata
 *
 * @param userId The Clerk user ID
 * @param setupStatus The current setup status object
 * @returns void
 */
export async function updateSetupCompleteFlag(
  userId: string,
  setupStatus: Record<string, boolean>,
) {
  try {
    const clerk = await clerkClient();

    // Fresh, not cached: `unsafeMetadata` is written back as a whole, so a
    // stale copy would undo changes made since it was cached.
    const user = await clerk.users.getUser(userId).catch(() => null);

    if (!user) {
      console.error('User not found when updating setup complete flag');
      return;
    }

    const isComplete = areAllStepsCompleted(setupStatus);

    // Only update if the setupComplete flag needs to change
    if (user.unsafeMetadata?.setupComplete !== isComplete) {
      await clerk.users.updateUser(userId, {
        unsafeMetadata: {
          ...user.unsafeMetadata,
          setupComplete: isComplete,
        },
      });

      // Invalidate cache after updating user metadata
      await invalidateUserCache(userId);

      console.log(`Updated setupComplete flag to ${isComplete} for user ${userId}`);
    }
  } catch (error) {
    console.error('Failed to update setup complete flag:', error);
  }
}

/**
 * Marks a step as complete for a specific user ID
 * This version is designed for webhook handlers where currentUser() isn't available
 *
 * @param step The setup step to mark as complete
 * @param userId The Clerk user ID to mark the step complete for
 * @returns Object containing success status and updated setup status
 */
export async function markStepCompleteForUser(step: ExpertSetupStep, userId: string) {
  try {
    // Initialize Clerk client
    const clerk = await clerkClient();

    // Get user by ID using cached lookup
    const user = await getCachedUserById(userId);

    if (!user) {
      return { success: false, error: 'User not found' };
    }

    // Check if user has an expert role
    const isExpert = hasExpertRole(user);

    if (!isExpert) {
      return { success: false, error: 'User is not an expert' };
    }

    // Get current setup status
    const currentSetup = (user.unsafeMetadata?.expertSetup as Record<string, boolean>) || {};

    // If step is already marked as complete, don't do anything
    if (currentSetup[step]) {
      return {
        success: true,
        setupStatus: currentSetup,
      };
    }

    // Mark the step and sync `setupComplete` in one update
    const { expertSetup: updatedSetup, unsafeMetadata } = withSetupStep(
      user.unsafeMetadata,
      step,
      true,
    );
    await clerk.users.updateUser(user.id, { unsafeMetadata });

    // Invalidate cache after updating user metadata
    await invalidateUserCache(userId);

    revalidateSetupPaths();

    return {
      success: true,
      setupStatus: updatedSetup,
    };
  } catch (error) {
    console.error('Failed to mark step complete for user:', error);
    return {
      success: false,
      error: 'Failed to mark step as complete',
    };
  }
}

/**
 * Updates the status of a specific setup step for a user (true or false)
 * This version is designed for webhook handlers where we need to set steps to false
 *
 * @param step The setup step to update
 * @param userId The Clerk user ID to update the step for
 * @param completed Whether the step is completed (true) or not (false)
 * @returns Object containing success status and updated setup status
 */
export async function updateSetupStepForUser(
  step: ExpertSetupStep,
  userId: string,
  completed: boolean,
) {
  try {
    // Initialize Clerk client
    const clerk = await clerkClient();

    // Get user by ID using cached lookup
    const user = await getCachedUserById(userId);

    if (!user) {
      return { success: false, error: 'User not found' };
    }

    // Check if user has an expert role
    const isExpert = hasExpertRole(user);

    if (!isExpert) {
      return { success: false, error: 'User is not an expert' };
    }

    // Get current setup status
    const currentSetup = (user.unsafeMetadata?.expertSetup as Record<string, boolean>) || {};

    // If step is already at the desired status, don't do anything
    if (currentSetup[step] === completed) {
      return {
        success: true,
        setupStatus: currentSetup,
      };
    }

    // Set the step and sync `setupComplete` in one update
    const { expertSetup: updatedSetup, unsafeMetadata } = withSetupStep(
      user.unsafeMetadata,
      step,
      completed,
    );
    await clerk.users.updateUser(user.id, { unsafeMetadata });

    // Invalidate cache after updating user metadata
    await invalidateUserCache(userId);

    revalidateSetupPaths();

    return {
      success: true,
      setupStatus: updatedSetup,
    };
  } catch (error) {
    console.error('Failed to update setup step for user:', error);
    return {
      success: false,
      error: 'Failed to update setup step',
    };
  }
}
