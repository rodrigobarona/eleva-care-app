import * as Sentry from '@sentry/nextjs';
import { workflows } from '@/config/email-workflows';
import { db } from '@/drizzle/db';
import { UserTable } from '@/drizzle/schema';
import { toPlainText } from '@react-email/render';
import { eq } from 'drizzle-orm';
import { Resend } from 'resend';

import { EmailPayloadError } from './workflow';

/**
 * Sends a workflow email with Resend (this replaced Novu).
 *
 * - The workflow (config/email-workflows.ts) validates the payload and builds
 *   the subject and HTML; a bad payload is an error here, reported to Sentry.
 * - `idempotencyKey` (formerly Novu's transactionId) is passed to Resend, which
 *   sends a given key once for 24 hours: webhook retries and overlapping cron
 *   runs don't send twice.
 * - Rate limits and Resend outages are retried with backoff.
 */

const workflowsById = new Map(workflows.map((definition) => [definition.id, definition]));

let resend: Resend | null = null;
function getResend() {
  if (!process.env.RESEND_API_KEY) throw new Error('RESEND_API_KEY is not set');
  resend ??= new Resend(process.env.RESEND_API_KEY);
  return resend;
}

export type EmailRecipient = {
  /** Kept for logs (was the Novu subscriber id). */
  subscriberId?: string;
  email?: string | null;
  firstName?: string | null;
  lastName?: string | null;
};

export type SendWorkflowEmailResult =
  | { ok: true; messageIds: string[]; duplicate: boolean }
  | { ok: false; error: string };

/** Who gets admin alerts (system health, webhook failures). */
export const ADMIN_SUBSCRIBER_ID = 'admin';

const isEmail = (value: string | null | undefined): value is string =>
  Boolean(value && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value !== 'no-email@eleva.care');

/**
 * The address to send to. Novu kept subscribers' addresses on its side, so
 * some callers pass only an id: an expert's Clerk id (looked up in our users
 * table), `admin` (ADMIN_ALERT_EMAIL, else SUPPORT_EMAIL), or a guest id that
 * is the email itself (`guest_<email>`).
 */
export async function resolveRecipientEmail(to: EmailRecipient): Promise<string | null> {
  const direct = to.email?.trim();
  if (isEmail(direct)) return direct;

  const id = to.subscriberId?.trim() ?? '';
  if (id === ADMIN_SUBSCRIBER_ID) {
    const admin = process.env.ADMIN_ALERT_EMAIL || process.env.SUPPORT_EMAIL;
    return isEmail(admin) ? admin : null;
  }
  const guest = id.startsWith('guest_') ? id.slice('guest_'.length) : id;
  if (isEmail(guest)) return guest;
  if (id.startsWith('user_')) {
    const user = await db.query.UserTable.findFirst({
      where: eq(UserTable.clerkUserId, id),
      columns: { email: true },
    });
    return isEmail(user?.email) ? user.email : null;
  }
  return null;
}

const RETRY_DELAYS_MS = [1_000, 3_000, 8_000];
const RETRYABLE = new Set([
  'rate_limit_exceeded',
  'application_error',
  'internal_server_error',
  // Another send with this key is still in flight: wait and ask again.
  'concurrent_idempotent_requests',
]);
/** Resend has already accepted this key (with a different body if the content changed). */
const ALREADY_SENT = new Set(['invalid_idempotent_request']);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function fail(workflowId: string, error: unknown, extra: Record<string, unknown> = {}) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[email] ${workflowId} not sent: ${message}`, extra);
  Sentry.captureException(error instanceof Error ? error : new Error(message), {
    tags: { emailWorkflow: workflowId },
    extra,
  });
  return { ok: false as const, error: message };
}

export async function sendWorkflowEmail({
  workflowId,
  to,
  payload,
  idempotencyKey,
  subjectOverride,
}: {
  workflowId: string;
  to: EmailRecipient;
  payload?: Record<string, unknown>;
  /** Same key → sent at most once (24 h window). Scoped to the workflow. */
  idempotencyKey?: string;
  subjectOverride?: string;
}): Promise<SendWorkflowEmailResult> {
  const definition = workflowsById.get(workflowId);
  if (!definition) return fail(workflowId, new Error(`Unknown email workflow "${workflowId}"`));

  let address: string | null;
  try {
    address = await resolveRecipientEmail(to);
  } catch (error) {
    return fail(workflowId, error, { subscriberId: to.subscriberId, kind: 'recipient-lookup' });
  }
  if (!address) {
    return fail(workflowId, new Error('No recipient email address'), {
      subscriberId: to.subscriberId,
    });
  }

  let emails;
  try {
    emails = await definition.render(payload ?? {});
  } catch (error) {
    return fail(workflowId, error, {
      subscriberId: to.subscriberId,
      kind: error instanceof EmailPayloadError ? 'payload' : 'render',
    });
  }

  const from = process.env.RESEND_EMAIL_BOOKINGS_FROM;
  if (!from) return fail(workflowId, new Error('RESEND_EMAIL_BOOKINGS_FROM is not set'));

  const messageIds: string[] = [];
  let duplicate = false;
  for (const [index, email] of emails.entries()) {
    const key = idempotencyKey
      ? `${workflowId}:${idempotencyKey}${emails.length > 1 ? `:${index}` : ''}`.slice(0, 256)
      : undefined;

    for (let attempt = 0; ; attempt += 1) {
      let response;
      try {
        response = await getResend().emails.send(
          {
            from,
            to: address,
            subject: subjectOverride ?? email.subject,
            html: email.body,
            text: toPlainText(email.body),
          },
          key ? { idempotencyKey: key } : undefined,
        );
      } catch (error) {
        if (attempt < RETRY_DELAYS_MS.length) {
          await sleep(RETRY_DELAYS_MS[attempt]);
          continue;
        }
        return fail(workflowId, error, { subscriberId: to.subscriberId, idempotencyKey: key });
      }

      const { data, error } = response;
      if (!error) {
        if (data?.id) messageIds.push(data.id);
        break;
      }
      if (ALREADY_SENT.has(error.name)) {
        duplicate = true;
        console.warn(`[email] ${workflowId} already sent for ${key}; skipped`);
        break;
      }
      if (RETRYABLE.has(error.name) && attempt < RETRY_DELAYS_MS.length) {
        await sleep(RETRY_DELAYS_MS[attempt]);
        continue;
      }
      return fail(workflowId, new Error(`${error.name}: ${error.message}`), {
        subscriberId: to.subscriberId,
        idempotencyKey: key,
      });
    }
  }

  console.log(`[email] ${workflowId} sent`, { subscriberId: to.subscriberId, messageIds });
  return { ok: true, messageIds, duplicate };
}
