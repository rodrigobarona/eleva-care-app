import { hasRole, RoleUpdateError, updateUserRole } from '@/lib/auth/roles.server';
import { listAdminUsers } from '@/server/admin/users';
import type { ApiResponse, ApiUser, UpdateRoleRequest } from '@/types/api';
import { auth } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';

export async function GET(req: Request) {
  try {
    const { userId } = await auth();

    if (!userId) {
      return NextResponse.json(
        {
          success: false,
          error: 'Unauthorized',
        } as ApiResponse<null>,
        { status: 401 },
      );
    }

    // Verify admin role
    const isAdmin = await hasRole('admin');
    const isSuperAdmin = await hasRole('superadmin');
    if (!isAdmin && !isSuperAdmin) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden',
        } as ApiResponse<null>,
        { status: 403 },
      );
    }

    // Get query parameters
    const url = new URL(req.url);
    const page = Number.parseInt(url.searchParams.get('page') || '1') || 1;
    const search = url.searchParams.get('search') || '';

    const { users, total } = await listAdminUsers({ page, search });

    return NextResponse.json({
      success: true,
      data: {
        users,
        total,
      },
    } as ApiResponse<{ users: ApiUser[]; total: number }>);
  } catch (error) {
    console.error('Error fetching users:', error);
    return NextResponse.json(
      {
        success: false,
        error: 'Internal server error',
      } as ApiResponse<null>,
      { status: 500 },
    );
  }
}

export async function PATCH(req: Request) {
  try {
    const { userId: targetUserId, roles } = (await req.json()) as UpdateRoleRequest;
    await updateUserRole(targetUserId, roles);

    // Format roles as readable string for success message
    const rolesStr = Array.isArray(roles) ? roles.join(', ') : roles;

    return NextResponse.json({
      success: true,
      message: `Roles updated successfully to: ${rolesStr}`,
    } as ApiResponse<null>);
  } catch (error) {
    if (error instanceof RoleUpdateError) {
      return NextResponse.json({ success: false, error: error.message } as ApiResponse<null>, {
        status: error.status,
      });
    }
    console.error('Error updating user role:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to update roles' } as ApiResponse<null>,
      { status: 500 },
    );
  }
}
