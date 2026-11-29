import {
  ADMIN_ROLES,
  ADMIN_ROUTES,
  ALL_ROLES,
  EXPERT_ROLES,
  EXPERT_ROUTES,
  PUBLIC_ROUTES,
  ROLE_ADMIN,
  ROLE_COMMUNITY_EXPERT,
  ROLE_LECTURER,
  ROLE_SUPERADMIN,
  ROLE_TOP_EXPERT,
  ROLE_USER,
  SPECIAL_AUTH_ROUTES,
} from '@/lib/constants/roles';

// Common types and constants
export type UserRole =
  | typeof ROLE_USER
  | typeof ROLE_TOP_EXPERT
  | typeof ROLE_COMMUNITY_EXPERT
  | typeof ROLE_LECTURER
  | typeof ROLE_ADMIN
  | typeof ROLE_SUPERADMIN;

export type UserRoles = UserRole | UserRole[];

export const ROLES = ALL_ROLES;

// Re-export constants for backward compatibility
export {
  ROLE_USER,
  ROLE_TOP_EXPERT,
  ROLE_COMMUNITY_EXPERT,
  ROLE_LECTURER,
  ROLE_ADMIN,
  ROLE_SUPERADMIN,
  ADMIN_ROLES,
  EXPERT_ROLES,
  PUBLIC_ROUTES,
  ADMIN_ROUTES,
  EXPERT_ROUTES,
  SPECIAL_AUTH_ROUTES,
};

/**
 * Roles from Clerk's `publicMetadata.role` (a string or an array) as an
 * array; users without a role are plain users. Shared by the server layout
 * and the client AuthorizationProvider so both read roles the same way.
 */
export function normalizeRoles(value: unknown): UserRole[] {
  // Lowercased, like the proxy's checkRoles, so both agree on hand-edited
  // values such as "Top_Expert".
  const list = Array.isArray(value) ? value : [value];
  const roles = list
    .filter((role): role is string => typeof role === 'string' && role !== '')
    .map((role) => role.toLowerCase() as UserRole);
  return roles.length > 0 ? roles : [ROLE_USER];
}

/** The expert roles (an admin is only an expert if they also hold one). */
export const EXPERT_ROLE_NAMES = [ROLE_TOP_EXPERT, ROLE_COMMUNITY_EXPERT] as const;
/** The admin roles. */
export const ADMIN_ROLE_NAMES = [ROLE_ADMIN, ROLE_SUPERADMIN] as const;

/** True when Clerk role metadata (string or array) holds any of `wanted`. */
export function rolesInclude(value: unknown, wanted: readonly UserRole[]): boolean {
  return normalizeRoles(value).some((role) => wanted.includes(role));
}

/** The one definition of "is an expert", from Clerk's `publicMetadata.role`. */
export function isExpertRole(value: unknown): boolean {
  return rolesInclude(value, EXPERT_ROLE_NAMES);
}

/** The one definition of "is an admin", from Clerk's `publicMetadata.role`. */
export function isAdminRole(value: unknown): boolean {
  return rolesInclude(value, ADMIN_ROLE_NAMES);
}

/** Every value is a known role (rejects typos and made-up roles). */
export function isValidRoleList(value: unknown): value is UserRole[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (role) => typeof role === 'string' && (ALL_ROLES as readonly string[]).includes(role),
    )
  );
}

// Role priority for UI purposes
export const ROLE_PRIORITY: Record<UserRole, number> = {
  [ROLE_SUPERADMIN]: 6,
  [ROLE_ADMIN]: 5,
  [ROLE_TOP_EXPERT]: 4,
  [ROLE_COMMUNITY_EXPERT]: 3,
  [ROLE_LECTURER]: 2,
  [ROLE_USER]: 1,
};

// Client-side role management
export async function getUserRole(userId: string): Promise<UserRoles> {
  const response = await fetch(`/api/users/${userId}/roles`);
  const data = await response.json();
  return data.role;
}

export async function updateUserRole(userId: string, roles: UserRoles): Promise<void> {
  const response = await fetch(`/api/users/${userId}/roles`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roles }),
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Failed to update role');
  }
}
