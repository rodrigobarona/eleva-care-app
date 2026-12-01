import type { UserRoles } from '@/lib/auth/roles';
import type { ApiUser } from '@/types/api';
import { clerkClient } from '@clerk/nextjs/server';
import 'server-only';

/**
 * Users for the admin pages and `/api/admin/users`. Callers check that the
 * user is an admin first.
 */

export const ADMIN_USERS_PER_PAGE = 10;

export async function listAdminUsers({
  page = 1,
  search = '',
}: {
  page?: number;
  search?: string;
} = {}): Promise<{ users: ApiUser[]; total: number }> {
  const clerk = await clerkClient();
  const [users, total] = await Promise.all([
    clerk.users.getUserList({
      query: search,
      limit: ADMIN_USERS_PER_PAGE,
      offset: (Math.max(page, 1) - 1) * ADMIN_USERS_PER_PAGE,
    }),
    clerk.users.getCount(),
  ]);

  return {
    users: users.data.map((user) => ({
      id: user.id,
      email: user.emailAddresses[0]?.emailAddress || '',
      name: user.firstName || '',
      role: (user.publicMetadata.role as UserRoles) || 'user',
    })),
    total,
  };
}
