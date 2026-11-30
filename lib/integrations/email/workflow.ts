import type { z } from 'zod';

/**
 * Email workflows, run in our own code (they used to run in Novu Cloud).
 *
 * `workflow()` keeps the shape of Novu's `@novu/framework` API so the
 * definitions in `config/email-workflows.ts` stay as they were: a payload
 * schema plus steps. Only the email step does anything; in-app steps are
 * ignored (there is no in-app inbox any more).
 *
 * Unlike before, a payload that doesn't match its schema fails right here,
 * with the reason, instead of silently inside Novu Cloud.
 */

export type EmailContent = { subject: string; body: string };

type StepApi = {
  email: (stepId: string, build: () => Promise<EmailContent> | EmailContent) => Promise<void>;
  inApp: (stepId: string, build: () => unknown) => Promise<void>;
};

type WorkflowOptions<Schema extends z.ZodTypeAny> = {
  name?: string;
  description?: string;
  payloadSchema: Schema;
  tags?: string[];
  /** Kept from the Novu definitions; not used. */
  preferences?: unknown;
};

export type EmailWorkflow = {
  id: string;
  name?: string;
  /** Validates the payload (applying schema defaults) and builds the emails. */
  render: (payload: unknown) => Promise<EmailContent[]>;
};

export class EmailPayloadError extends Error {
  constructor(workflowId: string, details: string) {
    super(`Invalid payload for email workflow "${workflowId}": ${details}`);
    this.name = 'EmailPayloadError';
  }
}

export function workflow<Schema extends z.ZodTypeAny>(
  id: string,
  run: (context: { payload: z.output<Schema>; step: StepApi }) => Promise<void>,
  options: WorkflowOptions<Schema>,
): EmailWorkflow {
  return {
    id,
    name: options.name,
    async render(rawPayload) {
      const parsed = options.payloadSchema.safeParse(rawPayload ?? {});
      if (!parsed.success) {
        const issues = parsed.error.issues
          .map((issue) => `${issue.path.join('.') || '(payload)'}: ${issue.message}`)
          .join('; ');
        throw new EmailPayloadError(id, issues);
      }

      const emails: EmailContent[] = [];
      await run({
        payload: parsed.data,
        step: {
          email: async (_stepId, build) => {
            emails.push(await build());
          },
          inApp: async () => {},
        },
      });
      return emails;
    },
  };
}
