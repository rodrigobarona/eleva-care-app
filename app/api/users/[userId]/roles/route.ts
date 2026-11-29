import type { UserRoles } from '@/lib/auth/roles';
import {
  getUserRolesById,
  hasRole,
  RoleUpdateError,
  updateUserRole,
} from '@/lib/auth/roles.server';
import { auth } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export async function GET(_request: NextRequest, props: { params: Promise<{ userId: string }> }) {
  try {
    const params = await props.params;
    const { userId: currentUserId } = await auth();

    if (!currentUserId) {
      return NextResponse.json(
        { error: 'Unauthorized', message: 'User not authenticated' },
        { status: 401 },
      );
    }

    const isAdmin = await hasRole('admin');
    const isSuperAdmin = await hasRole('superadmin');

    if (!isAdmin && !isSuperAdmin && currentUserId !== params.userId) {
      return NextResponse.json(
        { error: 'Forbidden', message: 'Insufficient permissions' },
        { status: 403 },
      );
    }

    // The requested user's roles (an admin looking at someone else, or the
    // user themself), not the caller's.
    const role = await getUserRolesById(params.userId);
    if (!role) {
      return NextResponse.json({ error: 'Not Found', message: 'User not found' }, { status: 404 });
    }
    return NextResponse.json({ role });
  } catch (error) {
    console.error('Error fetching user role:', error);
    return NextResponse.json(
      { error: 'Internal Server Error', message: 'Failed to fetch user role' },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest, props: { params: Promise<{ userId: string }> }) {
  try {
    const params = await props.params;
    const body = await request.json();
    const { roles } = body as { roles: UserRoles };

    await updateUserRole(params.userId, roles);

    // Format roles as readable string for success message
    const rolesStr = Array.isArray(roles) ? roles.join(', ') : roles;

    return NextResponse.json({
      success: true,
      message: `Role(s) updated successfully to: ${rolesStr}`,
    });
  } catch (error) {
    if (error instanceof RoleUpdateError) {
      return NextResponse.json(
        { error: 'Role update refused', message: error.message },
        { status: error.status },
      );
    }
    console.error('Error updating user role:', error);
    return NextResponse.json(
      { error: 'Internal Server Error', message: 'Failed to update roles' },
      { status: 500 },
    );
  }
}
