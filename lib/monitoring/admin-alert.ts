import * as Sentry from '@sentry/nextjs';

/**
 * For problems a person has to fix: money that must be moved by hand, a
 * Stripe event that was never processed, a cron job that failed.
 *
 * These used to be console lines only ("MANUAL RECOVERY", "MANUAL CHECK"),
 * which nobody sees. Now each one is logged, reported to Sentry, and emailed
 * to the admin address (ADMIN_ALERT_EMAIL, else SUPPORT_EMAIL), at most once
 * a day per `key` so a daily job doesn't send the same email every run.
 *
 * Never throws: alerting must not break the job that raised it.
 */

const EMAIL_ONCE_PER_SECONDS = 24 * 60 * 60;

export type AdminAlert = {
  /** Stable id for this problem (e.g. `refund-failed:pi_123`); one email a day per key. */
  key: string;
  /** One line: what happened. */
  title: string;
  /** What to do about it. */
  action?: string;
  details?: Record<string, unknown>;
  error?: unknown;
};

export async function alertAdmin({ key, title, action, details, error }: AdminAlert) {
  // One line, so log search finds the whole alert.
  console.error(
    `🚨 ${title}${action ? ` → ${action}` : ''}${details ? ` ${JSON.stringify(details)}` : ''}${
      error ? ` (${error instanceof Error ? error.message : String(error)})` : ''
    }`,
  );

  try {
    const extra = { key, action, ...details };
    if (error) {
      Sentry.captureException(error instanceof Error ? error : new Error(String(error)), {
        level: 'error',
        tags: { adminAlert: key.split(':')[0] },
        extra: { title, ...extra },
      });
    } else {
      Sentry.captureMessage(title, {
        level: 'error',
        tags: { adminAlert: key.split(':')[0] },
        extra,
      });
    }
  } catch (sentryError) {
    console.error('Could not report the alert to Sentry:', sentryError);
  }

  try {
    const { redisManager } = await import('@/lib/redis/manager');
    const firstToday = await redisManager
      .setNx(`admin-alert:${key}`, new Date().toISOString(), EMAIL_ONCE_PER_SECONDS)
      // Redis down: better a repeated email than none.
      .catch(() => true);
    if (!firstToday) return;

    // Lazy imports keep this helper free of import cycles.
    const { resolveRecipientEmail, ADMIN_SUBSCRIBER_ID } = await import('@/lib/integrations/email');
    const { sendEmail } = await import('@/lib/integrations/email/email');
    const to = await resolveRecipientEmail({ subscriberId: ADMIN_SUBSCRIBER_ID });
    if (!to) {
      console.warn('No admin email (ADMIN_ALERT_EMAIL / SUPPORT_EMAIL) for alerts');
      return;
    }

    const errorText = error instanceof Error ? error.message : error ? String(error) : undefined;
    const rows = Object.entries(details ?? {})
      .filter(([, value]) => value !== undefined && value !== null && value !== '')
      .map(
        ([name, value]) =>
          `<tr><td style="padding:2px 12px 2px 0;color:#666">${escape(name)}</td><td>${escape(
            typeof value === 'string' ? value : JSON.stringify(value),
          )}</td></tr>`,
      )
      .join('');

    const result = await sendEmail({
      to,
      subject: `🚨 Eleva: ${title}`.slice(0, 200),
      html: `<p><strong>${escape(title)}</strong></p>
${action ? `<p>What to do: ${escape(action)}</p>` : ''}
${rows ? `<table style="font-family:monospace;font-size:13px">${rows}</table>` : ''}
${errorText ? `<p style="font-family:monospace;font-size:13px">Error: ${escape(errorText)}</p>` : ''}
<p style="color:#666;font-size:12px">Alert key: ${escape(key)}. Sent at most once a day per key; details are in Sentry and the Vercel logs.</p>`,
    });
    if (!result.success) throw new Error(result.error);
  } catch (emailError) {
    console.error('Could not email the admin alert:', emailError);
  }
}

function escape(value: unknown) {
  return String(value ?? '').replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);
}
