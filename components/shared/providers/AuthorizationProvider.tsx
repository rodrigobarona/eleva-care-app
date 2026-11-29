'use client';

import { normalizeRoles, type UserRole } from '@/lib/auth/roles';
import { useUser } from '@clerk/nextjs';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { createContext, useContext, useMemo } from 'react';

interface AuthorizationContextType {
  roles: UserRole[];
  hasRole: (roleToCheck: UserRole | UserRole[]) => boolean;
  isLoading: boolean;
  /** True once the roles come from Clerk itself, not the server's copy. */
  isLive: boolean;
}

const AuthorizationContext = createContext<AuthorizationContextType>({
  roles: [],
  hasRole: () => false,
  isLoading: true,
  isLive: false,
});

export function AuthorizationProvider({
  children,
  initialRoles,
}: {
  children: React.ReactNode;
  /**
   * Roles the server already read (private layout). Used until Clerk's
   * browser script has loaded, so role-gated UI (the sidebar) renders in
   * the server HTML instead of appearing only after Clerk loads.
   *
   * For display only: they come from a short-lived cache, so they can be a
   * few minutes stale. Access is enforced on the server by each page/API,
   * and `RequireRole redirectTo` waits for Clerk's live roles.
   */
  initialRoles?: UserRole[];
}) {
  const { user, isLoaded, isSignedIn } = useUser();

  // Derive roles directly from user metadata (live once Clerk has loaded)
  const roles = useMemo((): UserRole[] => {
    if (!isLoaded) return initialRoles ?? [];
    if (!isSignedIn) return [];
    return normalizeRoles(user?.publicMetadata?.role);
  }, [isLoaded, isSignedIn, user, initialRoles]);

  const isLoading = !isLoaded && !initialRoles;

  const hasRole = (roleToCheck: UserRole | UserRole[]): boolean => {
    if (roles.length === 0) return false;
    const rolesToCheck = Array.isArray(roleToCheck) ? roleToCheck : [roleToCheck];
    return roles.some((role) => rolesToCheck.includes(role as UserRole));
  };

  return (
    <AuthorizationContext.Provider
      value={{
        roles,
        hasRole,
        isLoading,
        isLive: isLoaded,
      }}
    >
      {children}
    </AuthorizationContext.Provider>
  );
}

export function useAuthorization() {
  return useContext(AuthorizationContext);
}

// Client-side role helper hooks
export function useIsAdmin(): boolean {
  const { hasRole } = useAuthorization();
  return hasRole(['admin', 'superadmin']);
}

export function useIsExpert(): boolean {
  const { hasRole } = useAuthorization();
  return hasRole(['community_expert', 'top_expert']);
}

export function useIsTopExpert(): boolean {
  const { hasRole } = useAuthorization();
  return hasRole('top_expert');
}

export function useIsCommunityExpert(): boolean {
  const { hasRole } = useAuthorization();
  return hasRole('community_expert');
}

// Authorization component for role-based UI rendering
interface RequireRoleProps {
  children: ReactNode;
  roles: UserRole | UserRole[];
  fallback?: ReactNode;
  redirectTo?: string;
}

export function RequireRole({ children, roles, fallback, redirectTo }: RequireRoleProps) {
  const { hasRole, isLoading, isLive } = useAuthorization();

  // Never redirect on the server's (possibly stale) copy of the roles.
  if (isLoading || (redirectTo && !isLive)) {
    return null;
  }

  const hasAccess = hasRole(roles);

  if (!hasAccess) {
    if (redirectTo) {
      redirect(redirectTo);
    }
    return fallback || null;
  }

  return <>{children}</>;
}
