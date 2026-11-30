import { resolveRecipientEmail, sendWorkflowEmail } from '@/lib/integrations/email/send';
import { beforeEach, describe, expect, it } from '@jest/globals';

const mockSend = jest.fn();
const mockFindUser = jest.fn();
const mockCapture = jest.fn();

jest.mock('resend', () => ({
  Resend: jest.fn().mockImplementation(() => ({ emails: { send: mockSend } })),
}));
jest.mock('@/drizzle/db', () => ({
  db: { query: { UserTable: { findFirst: (...args: unknown[]) => mockFindUser(...args) } } },
}));
jest.mock('@sentry/nextjs', () => ({
  captureException: (...args: unknown[]) => mockCapture(...args),
}));
jest.mock('@react-email/render', () => ({ toPlainText: (html: string) => `text:${html}` }));
jest.mock('@/config/email-workflows', () => {
  // A real workflow built with the real `workflow()` helper.
  const { workflow } = jest.requireActual<typeof import('@/lib/integrations/email/workflow')>(
    '@/lib/integrations/email/workflow',
  );
  const { z } = jest.requireActual<typeof import('zod')>('zod');
  return {
    workflows: [
      workflow(
        'greeting',
        async ({ payload, step }) => {
          await step.inApp('ignored', async () => ({ subject: 'in-app', body: '' }));
          await step.email('email', async () => ({
            subject: `Hello ${payload.name}`,
            body: `<p>Hi ${payload.name} (${payload.locale})</p>`,
          }));
        },
        { payloadSchema: z.object({ name: z.string(), locale: z.string().default('en') }) },
      ),
    ],
  };
});

describe('sendWorkflowEmail', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    process.env.RESEND_API_KEY = 're_test';
    process.env.RESEND_EMAIL_BOOKINGS_FROM = 'Eleva Care <bookings@example.com>';
    process.env.ADMIN_ALERT_EMAIL = 'alerts@example.com';
    mockSend.mockResolvedValue({ data: { id: 'msg_1' }, error: null });
  });

  it('renders the workflow (with schema defaults) and sends it once with an idempotency key', async () => {
    const result = await sendWorkflowEmail({
      workflowId: 'greeting',
      to: { email: 'ana@example.com' },
      payload: { name: 'Ana' },
      idempotencyKey: 'meeting-1',
    });

    expect(result).toEqual({ ok: true, messageIds: ['msg_1'], duplicate: false });
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(mockSend).toHaveBeenCalledWith(
      {
        from: 'Eleva Care <bookings@example.com>',
        to: 'ana@example.com',
        subject: 'Hello Ana',
        html: '<p>Hi Ana (en)</p>',
        text: 'text:<p>Hi Ana (en)</p>',
      },
      { idempotencyKey: 'greeting:meeting-1' },
    );
  });

  it('fails loudly on a payload that does not match the schema (no send)', async () => {
    const result = await sendWorkflowEmail({
      workflowId: 'greeting',
      to: { email: 'ana@example.com' },
      payload: { name: 42 },
    });

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error).toContain(
      'Invalid payload for email workflow "greeting"',
    );
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockCapture).toHaveBeenCalledTimes(1);
  });

  it('reports unknown workflows and missing recipients', async () => {
    expect((await sendWorkflowEmail({ workflowId: 'nope', to: { email: 'a@b.co' } })).ok).toBe(
      false,
    );
    expect(
      (
        await sendWorkflowEmail({
          workflowId: 'greeting',
          to: { email: 'no-email@eleva.care' },
          payload: { name: 'A' },
        })
      ).ok,
    ).toBe(false);
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('treats a key Resend has already seen as sent, not as a failure', async () => {
    mockSend.mockResolvedValue({
      data: null,
      error: { name: 'invalid_idempotent_request', message: 'already used' },
    });

    const result = await sendWorkflowEmail({
      workflowId: 'greeting',
      to: { email: 'ana@example.com' },
      payload: { name: 'Ana' },
      idempotencyKey: 'meeting-1',
    });
    expect(result).toEqual({ ok: true, messageIds: [], duplicate: true });
    expect(mockCapture).not.toHaveBeenCalled();
  });

  it('retries rate limits, then sends', async () => {
    jest.useFakeTimers();
    mockSend
      .mockResolvedValueOnce({
        data: null,
        error: { name: 'rate_limit_exceeded', message: 'slow' },
      })
      .mockResolvedValueOnce({ data: { id: 'msg_2' }, error: null });

    const pending = sendWorkflowEmail({
      workflowId: 'greeting',
      to: { email: 'ana@example.com' },
      payload: { name: 'Ana' },
    });
    await jest.advanceTimersByTimeAsync(1_000);
    await expect(pending).resolves.toEqual({ ok: true, messageIds: ['msg_2'], duplicate: false });
    expect(mockSend).toHaveBeenCalledTimes(2);
  });

  it('waits for a send still in flight with the same key instead of skipping it', async () => {
    jest.useFakeTimers();
    mockSend
      .mockResolvedValueOnce({
        data: null,
        error: { name: 'concurrent_idempotent_requests', message: 'in flight' },
      })
      .mockResolvedValueOnce({ data: { id: 'msg_3' }, error: null });

    const pending = sendWorkflowEmail({
      workflowId: 'greeting',
      to: { email: 'ana@example.com' },
      payload: { name: 'Ana' },
      idempotencyKey: 'meeting-1',
    });
    await jest.advanceTimersByTimeAsync(1_000);
    await expect(pending).resolves.toEqual({ ok: true, messageIds: ['msg_3'], duplicate: false });
  });

  it('does not retry a permanent error', async () => {
    mockSend.mockResolvedValue({
      data: null,
      error: { name: 'validation_error', message: 'bad from' },
    });
    const result = await sendWorkflowEmail({
      workflowId: 'greeting',
      to: { email: 'ana@example.com' },
      payload: { name: 'Ana' },
    });
    expect(result.ok).toBe(false);
    expect(mockSend).toHaveBeenCalledTimes(1);
  });
});

describe('resolveRecipientEmail', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.ADMIN_ALERT_EMAIL = 'alerts@example.com';
  });

  it('uses a given address, admin alerts, guest ids and expert ids', async () => {
    expect(await resolveRecipientEmail({ subscriberId: 'x', email: 'a@b.co' })).toBe('a@b.co');
    expect(await resolveRecipientEmail({ subscriberId: 'admin' })).toBe('alerts@example.com');
    expect(await resolveRecipientEmail({ subscriberId: 'guest_c@d.co' })).toBe('c@d.co');
    expect(await resolveRecipientEmail({ subscriberId: 'e@f.co' })).toBe('e@f.co');

    mockFindUser.mockResolvedValue({ email: 'expert@example.com' });
    expect(await resolveRecipientEmail({ subscriberId: 'user_123' })).toBe('expert@example.com');

    mockFindUser.mockResolvedValue(undefined);
    expect(await resolveRecipientEmail({ subscriberId: 'user_404' })).toBeNull();
    expect(await resolveRecipientEmail({ subscriberId: 'cus_123' })).toBeNull();
  });
});
