import { Callout, Panel, SectionHeading, StatusBadge } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import {
  EXPERT_SETUP_STEPS,
  type ExpertSetupStep,
  SETUP_STEP_HREFS,
} from '@/lib/expert-setup-steps';
import { cn } from '@/lib/utils';
import type { AttentionItem } from '@/server/dashboard-insights';
import { ArrowRight, Check } from 'lucide-react';
import type { getTranslations } from 'next-intl/server';
import Link from 'next/link';

import type { DashboardTranslator } from './dashboard-view';

type SetupTranslator = Awaited<ReturnType<typeof getTranslations<'app.setup'>>>;

/* ---------- Needs attention ---------- */

const ATTENTION_ACTIONS: Record<AttentionItem['kind'], string> = {
  calendar: '/account/security',
  stripeInfo: '/account/billing',
  payoutsPaused: '/account/billing',
  noAvailability: '/booking/schedule',
};

/**
 * Only shown when something would cost bookings or payouts; renders nothing
 * otherwise.
 */
export function NeedsAttention({
  items,
  t,
  formatDay,
}: {
  items: AttentionItem[];
  t: DashboardTranslator;
  formatDay: (date: Date) => string;
}) {
  if (items.length === 0) return null;
  return (
    <section aria-label={t('attention.label')} className="space-y-3">
      {items.map((item) => (
        <Callout
          key={item.kind}
          tone={item.kind === 'payoutsPaused' ? 'danger' : 'warning'}
          title={t(`attention.${item.kind}.title`)}
          action={
            <Button asChild size="sm" variant="outline">
              <Link href={ATTENTION_ACTIONS[item.kind]}>{t(`attention.${item.kind}.action`)}</Link>
            </Button>
          }
        >
          {item.kind === 'stripeInfo' && item.deadline
            ? t('attention.stripeInfo.descriptionBy', { date: formatDay(item.deadline) })
            : item.kind === 'noAvailability'
              ? t('attention.noAvailability.description', { service: item.serviceName })
              : t(`attention.${item.kind}.description`)}
        </Callout>
      ))}
    </section>
  );
}

/* ---------- Setup checklist ---------- */

/**
 * The setup steps on the dashboard while setup isn't finished: progress, the
 * next step with its button, and the rest as a short list.
 */
export function SetupChecklistCard({
  status,
  t,
  tSetup,
}: {
  status: Partial<Record<ExpertSetupStep, boolean>>;
  t: DashboardTranslator;
  tSetup: SetupTranslator;
}) {
  const steps = EXPERT_SETUP_STEPS.map((id) => ({ id, done: status[id] === true }));
  const doneCount = steps.filter((step) => step.done).length;
  const next = steps.find((step) => !step.done);
  // Payouts need a verified identity first (same rule as the setup page).
  const nextHref =
    next?.id === 'payment' && status.identity !== true
      ? '/account/identity?redirectTo=billing'
      : next
        ? SETUP_STEP_HREFS[next.id]
        : '/setup';

  return (
    <section aria-labelledby="dashboard-setup" className="space-y-3">
      <SectionHeading
        id="dashboard-setup"
        title={t('setupCard.title')}
        description={t('setupCard.description')}
        actions={
          <StatusBadge tone="neutral">
            {tSetup('progress', { done: doneCount, total: steps.length })}
          </StatusBadge>
        }
      />
      <Panel className="space-y-5 sm:p-5">
        <div
          className="h-1.5 overflow-hidden rounded-full bg-eleva-neutral-200"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={steps.length}
          aria-valuenow={doneCount}
          aria-label={tSetup('progress', { done: doneCount, total: steps.length })}
        >
          <div
            className="h-full rounded-full bg-eleva-primary transition-all"
            style={{ width: `${(doneCount / steps.length) * 100}%` }}
          />
        </div>

        {next && (
          <div className="flex flex-col gap-3 rounded-md bg-eleva-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wide text-eleva-primary">
                {t('setupCard.next')}
              </p>
              <p className="mt-1 text-sm font-medium text-eleva-neutral-900">
                {tSetup(`steps.${next.id}.title`)}
              </p>
              <p className="mt-0.5 text-sm text-eleva-neutral-900/60">
                {tSetup(`steps.${next.id}.description`)}
              </p>
            </div>
            <Button asChild size="sm" className="shrink-0">
              <Link href={nextHref}>
                {tSetup(`steps.${next.id}.action`)}
                <ArrowRight aria-hidden />
              </Link>
            </Button>
          </div>
        )}

        <ol className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {steps.map((step, index) => (
            <li key={step.id} className="flex items-center gap-2.5 text-sm">
              <span
                className={cn(
                  'flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-medium',
                  step.done
                    ? 'bg-eleva-success/10 text-eleva-success'
                    : 'bg-eleva-neutral-900/5 text-eleva-neutral-900/60',
                )}
              >
                {step.done ? <Check className="size-3" aria-hidden /> : index + 1}
              </span>
              <Link
                href={SETUP_STEP_HREFS[step.id]}
                className={cn(
                  'min-w-0 truncate hover:underline',
                  step.done ? 'text-eleva-neutral-900/50' : 'text-eleva-neutral-900',
                )}
              >
                {tSetup(`steps.${step.id}.title`)}
                {step.done && <span className="sr-only">, {tSetup('done')}</span>}
              </Link>
            </li>
          ))}
        </ol>
      </Panel>
    </section>
  );
}
