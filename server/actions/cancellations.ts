'use server';

import { CANCELLATION_REASONS } from '@/lib/constants/cancellations';
import {
  type CancellationResult,
  cancelPack,
  cancelSession,
  type PackCancellationPreview,
  previewPackCancellation,
  previewSessionCancellation,
  type SessionCancellationPreview,
} from '@/server/cancellations';
import { auth } from '@clerk/nextjs/server';
import { refresh } from 'next/cache';
import { z } from 'zod';

/**
 * Expert-only actions to cancel a booked session or a session pack (see
 * server/cancellations.ts). Each one checks the signed-in user owns the
 * session or pack: server actions are public endpoints.
 */

const reasonSchema = z.enum(CANCELLATION_REASONS);
const noteSchema = z.string().trim().max(1000).optional();

const cancelSessionSchema = z
  .object({
    meetingId: z.string().uuid(),
    reason: reasonSchema,
    refundMode: z.enum(['none', 'full', 'partial']),
    refundAmount: z.number().int().positive().optional(),
    note: noteSchema,
  })
  .refine((input) => input.reason !== 'other' || Boolean(input.note), {
    message: 'A note is required when the reason is "other"',
    path: ['note'],
  });

const cancelPackSchema = z
  .object({
    packPurchaseId: z.string().uuid(),
    reason: reasonSchema,
    refundMode: z.enum(['none', 'full', 'unused', 'partial']),
    refundAmount: z.number().int().positive().optional(),
    note: noteSchema,
    cancelUpcomingSessions: z.boolean(),
  })
  .refine((input) => input.reason !== 'other' || Boolean(input.note), {
    message: 'A note is required when the reason is "other"',
    path: ['note'],
  });

type ActionError = { ok: false; code: 'UNAUTHORIZED' | 'VALIDATION_ERROR' | 'ERROR' };

export async function getSessionCancellationPreview(
  meetingId: string,
): Promise<{ ok: true; preview: SessionCancellationPreview } | { ok: false; code: string }> {
  const { userId } = await auth();
  if (!userId) return { ok: false, code: 'UNAUTHORIZED' };
  if (!z.string().uuid().safeParse(meetingId).success) {
    return { ok: false, code: 'VALIDATION_ERROR' };
  }
  try {
    return await previewSessionCancellation(meetingId, userId);
  } catch (error) {
    console.error('Session cancellation preview failed:', { meetingId, error });
    return { ok: false, code: 'ERROR' };
  }
}

export async function cancelSessionAction(
  input: z.input<typeof cancelSessionSchema>,
): Promise<CancellationResult | ActionError> {
  const parsed = cancelSessionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'VALIDATION_ERROR' };
  const { userId } = await auth();
  if (!userId) return { ok: false, code: 'UNAUTHORIZED' };
  try {
    const result = await cancelSession(userId, parsed.data);
    if (result.ok) refresh();
    return result;
  } catch (error) {
    console.error('Session cancellation failed:', { meetingId: parsed.data.meetingId, error });
    return { ok: false, code: 'ERROR' };
  }
}

export async function getPackCancellationPreview(
  packPurchaseId: string,
): Promise<{ ok: true; preview: PackCancellationPreview } | { ok: false; code: string }> {
  const { userId } = await auth();
  if (!userId) return { ok: false, code: 'UNAUTHORIZED' };
  if (!z.string().uuid().safeParse(packPurchaseId).success) {
    return { ok: false, code: 'VALIDATION_ERROR' };
  }
  try {
    return await previewPackCancellation(packPurchaseId, userId);
  } catch (error) {
    console.error('Pack cancellation preview failed:', { packPurchaseId, error });
    return { ok: false, code: 'ERROR' };
  }
}

export async function cancelPackAction(
  input: z.input<typeof cancelPackSchema>,
): Promise<CancellationResult | ActionError> {
  const parsed = cancelPackSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'VALIDATION_ERROR' };
  const { userId } = await auth();
  if (!userId) return { ok: false, code: 'UNAUTHORIZED' };
  try {
    const result = await cancelPack(userId, parsed.data);
    if (result.ok) refresh();
    return result;
  } catch (error) {
    console.error('Pack cancellation failed:', {
      packPurchaseId: parsed.data.packPurchaseId,
      error,
    });
    return { ok: false, code: 'ERROR' };
  }
}
