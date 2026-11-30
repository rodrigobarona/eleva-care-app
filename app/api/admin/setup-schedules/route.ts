import { adminAuthMiddleware } from '@/lib/auth/admin-middleware';
import { listSchedules } from '@/lib/integrations/qstash/client';
import { describeSyncResult, syncQStashSchedules } from '@/lib/integrations/qstash/schedules';
import type { ApiResponse } from '@/types/api';
import { NextResponse } from 'next/server';

// Add route segment config
export const preferredRegion = 'auto';
export const maxDuration = 60;

/**
 * GET: List all current QStash schedules
 */
export async function GET() {
  // Check admin authentication
  const authResponse = await adminAuthMiddleware();
  if (authResponse) return authResponse;

  try {
    const schedules = await listSchedules();
    return NextResponse.json({
      success: true,
      data: { schedules },
    } as ApiResponse<{ schedules: unknown[] }>);
  } catch (error) {
    console.error('Error listing schedules:', error);
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    return NextResponse.json(
      {
        success: false,
        error: `Failed to list schedules: ${errorMessage}`,
      } as ApiResponse<null>,
      { status: 500 },
    );
  }
}

/**
 * POST: Sync QStash schedules with config/qstash.ts (production URL only).
 * Previews by default; `?apply=true` makes the changes.
 */
export async function POST(request: Request) {
  // Check admin authentication
  const authResponse = await adminAuthMiddleware();
  if (authResponse) return authResponse;

  try {
    const apply = new URL(request.url).searchParams.get('apply') === 'true';
    const result = await syncQStashSchedules({ apply });

    return NextResponse.json({
      success: result.errors.length === 0,
      data: { message: describeSyncResult(result), result },
    } as ApiResponse<{ message: string; result: unknown }>);
  } catch (error) {
    console.error('Error syncing schedules:', error);
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    return NextResponse.json(
      {
        success: false,
        error: `Failed to sync schedules: ${errorMessage}`,
      } as ApiResponse<null>,
      { status: 500 },
    );
  }
}
