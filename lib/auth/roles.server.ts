import { getCachedUserById } from '@/lib/cache/clerk-cache';
import { invalidateUserCache } from '@/lib/cache/clerk-cache-utils';
import {
  ROLE_COMMUNITY_EXPERT,
  ROLE_SUPERADMIN,
  ROLE_TOP_EXPERT,
  ROLE_USER,
} from '@/lib/constants/roles';
import { auth, clerkClient } from '@clerk/nextjs/server';
import type { User } from '@clerk/nextjs/server';

import {
  ADMIN_ROLE_NAMES,
  EXPERT_ROLE_NAMES,
  isAdminRole,
  isExpertRole,
  isValidRoleList,
  normalizeRoles,
  rolesInclude,
  type UserRole,
  type UserRoles,
} from './roles';

/**
 * Server-side role management functions
 * These functions should only be used in Server Components or API routes
 */

/**
 * Helper function to get user by ID with fallback to Clerk on cache miss
 * This prevents false negatives when cache is cold or degraded
 */
async function getUserByIdWithFallback(userId: string): Promise<User | null> {
  let user = await getCachedUserById(userId);
  if (!user) {
    // Cold cache or eviction: fall back to Clerk to avoid false negatives
    const clerk = await clerkClient();
    user = await clerk.users.getUser(userId).catch(() => null);
  }
  return user;
}

/**
 * Middleware helper function to check if a user has any of the specified roles
 * @param userRoles - User roles from session metadata (string, array, or undefined)
 * @param requiredRoles - Array of roles to check against
 * @returns boolean indicating if the user has any of the required roles
 */
export function checkRoles(
  userRoles: string | string[] | unknown,
  requiredRoles: readonly string[],
): boolean {
  // Handle cases where userRoles is undefined/null
  if (!userRoles) return false;

  // Convert to array if it's a string
  const rolesArray = Array.isArray(userRoles)
    ? userRoles
    : typeof userRoles === 'string'
      ? [userRoles]
      : [];

  // Convert everything to lowercase for case-insensitive comparison
  const normalizedUserRoles = rolesArray.map((r) => r.toLowerCase());
  const normalizedRequiredRoles = requiredRoles.map((r) => r.toLowerCase());

  return normalizedUserRoles.some((role) => normalizedRequiredRoles.includes(role));
}

/** The signed-in user's roles (from Clerk), or null when signed out / not found. */
async function getCurrentUserRoles(): Promise<{ userId: string; roles: UserRole[] } | null> {
  const { userId } = await auth();
  if (!userId) return null;

  const user = await getUserByIdWithFallback(userId);
  if (!user) return null;

  return { userId, roles: normalizeRoles(user.publicMetadata?.role) };
}

/**
 * Check if the current user has any of the specified roles
 */
export async function hasAnyRole(roles: UserRole[]): Promise<boolean> {
  const current = await getCurrentUserRoles();
  return Boolean(current && rolesInclude(current.roles, roles));
}

/**
 * Check if the current user has the specified role
 */
export async function hasRole(role: UserRole): Promise<boolean> {
  return hasAnyRole([role]);
}

/**
 * Convenience function to check if user is an admin or superadmin
 */
export async function isAdmin(): Promise<boolean> {
  return hasAnyRole([...ADMIN_ROLE_NAMES]);
}

/**
 * Convenience function to check if user is any type of expert
 */
export async function isExpert(): Promise<boolean> {
  return hasAnyRole([...EXPERT_ROLE_NAMES]);
}

/**
 * Convenience function to check if user is a top expert
 */
export async function isTopExpert(): Promise<boolean> {
  return hasRole(ROLE_TOP_EXPERT);
}

/**
 * Convenience function to check if user is a community expert
 */
export async function isCommunityExpert(): Promise<boolean> {
  return hasRole(ROLE_COMMUNITY_EXPERT);
}

/**
 * The signed-in user's ID when they are an expert, otherwise null.
 *
 * Use this in every expert-only server action: actions can be called from
 * any URL, so the proxy's route rules don't protect them.
 */
export async function getAuthorizedExpertId(): Promise<string | null> {
  const current = await getCurrentUserRoles();
  return current && isExpertRole(current.roles) ? current.userId : null;
}

/**
 * Get the current user's role(s)
 */
export async function getUserRole(): Promise<UserRoles> {
  return (await getCurrentUserRoles())?.roles ?? ROLE_USER;
}

/** A given user's roles (admin tooling). */
export async function getUserRolesById(userId: string): Promise<UserRole[] | null> {
  const user = await getUserByIdWithFallback(userId);
  return user ? normalizeRoles(user.publicMetadata?.role) : null;
}

/** A role change that was refused; `status` is the HTTP status to answer with. */
export class RoleUpdateError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 401 | 403 | 404,
  ) {
    super(message);
    this.name = 'RoleUpdateError';
  }
}

/**
 * Update a user's role(s) (requires admin/superadmin).
 *
 * - roles must be known role names;
 * - only a superadmin can grant superadmin, or change a superadmin's roles;
 * - only `publicMetadata.role` changes: the rest of the user's public
 *   metadata (e.g. securityPreferences) is kept.
 */
export async function updateUserRole(userId: string, roles: UserRoles): Promise<void> {
  const { userId: currentUserId } = await auth();
  if (!currentUserId) throw new RoleUpdateError('Unauthorized', 401);

  const currentUser = await getUserByIdWithFallback(currentUserId);
  if (!currentUser) throw new RoleUpdateError('User not found', 404);

  const actorRoles = normalizeRoles(currentUser.publicMetadata?.role);
  const actorIsSuperAdmin = actorRoles.includes(ROLE_SUPERADMIN);
  if (!isAdminRole(actorRoles)) {
    throw new RoleUpdateError('Insufficient permissions', 403);
  }

  const newRoles = Array.isArray(roles) ? roles : [roles];
  if (!isValidRoleList(newRoles)) {
    throw new RoleUpdateError('Unknown role', 400);
  }
  if (newRoles.includes(ROLE_SUPERADMIN) && !actorIsSuperAdmin) {
    throw new RoleUpdateError('Only superadmins can assign the superadmin role', 403);
  }

  const targetRoles = await getUserRolesById(userId);
  if (!targetRoles) throw new RoleUpdateError('User not found', 404);
  if (targetRoles.includes(ROLE_SUPERADMIN) && !actorIsSuperAdmin) {
    throw new RoleUpdateError("Only superadmins can change a superadmin's roles", 403);
  }
  // Removing your own superadmin role could leave nobody able to manage
  // superadmins: another superadmin has to do it.
  if (userId === currentUserId && actorIsSuperAdmin && !newRoles.includes(ROLE_SUPERADMIN)) {
    throw new RoleUpdateError('You cannot remove your own superadmin role', 403);
  }

  // updateUserMetadata merges top-level keys; updateUser would replace the
  // whole publicMetadata object.
  const clerk = await clerkClient();
  await clerk.users.updateUserMetadata(userId, {
    publicMetadata: { role: newRoles },
  });

  // Invalidate cache after updating user roles
  await invalidateUserCache(userId);
}
