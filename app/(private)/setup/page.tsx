import { RefreshWhenVisible } from '@/components/features/expert-setup/RefreshWhenVisible';
import { SetupCompletePublishCard } from '@/components/features/expert-setup/SetupCompletePublishCard';
import { SetupConfetti } from '@/components/features/expert-setup/SetupConfetti';
import { PageContainer, PageHeader, Panel, PanelRow, StatusBadge } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { db } from '@/drizzle/db';
import { ProfileTable } from '@/drizzle/schema';
import { getCachedUserById } from '@/lib/cache/clerk-cache';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { cn } from '@/lib/utils';
import { EXPERT_SETUP_STEPS, type ExpertSetupStep } from '@/server/expert-setup-steps';
import { auth } from '@clerk/nextjs/server';
import { eq } from 'drizzle-orm';
import { Check } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { redirect } from 'next/navigation';

/** Where each step is done. */
const STEP_HREFS: Record<ExpertSetupStep, string> = {
  profile: '/booking/expert',
  availability: '/booking/schedule',
  events: '/booking/events',
  google_account: '/account/security',
  identity: '/account/identity',
  payment: '/account/billing',
};

export default async function ExpertSetupPage() {
  const { userId } = await auth();
  if (!userId) redirect('/sign-in');

  // Read only: steps are marked by the actions and webhooks that complete
  // them. The user is Redis-cached (and shared with the layout).
  const [user, profile, locale] = await Promise.all([
    getCachedUserById(userId),
    db.query.ProfileTable.findFirst({
      where: eq(ProfileTable.clerkUserId, userId),
      columns: { published: true },
    }),
    getPrivateLocale(),
  ]);
  const t = await getTranslations({ locale, namespace: 'app.setup' });

  const status = (user?.unsafeMetadata?.expertSetup as Record<string, boolean> | undefined) ?? {};
  const steps = EXPERT_SETUP_STEPS.map((id, index) => ({
    id,
    number: index + 1,
    completed: status[id] === true,
  }));
  const doneCount = steps.filter((step) => step.completed).length;
  const allComplete = doneCount === steps.length;
  const identityDone = status.identity === true;

  return (
    <PageContainer width="narrow">
      <RefreshWhenVisible />
      <SetupConfetti active={allComplete} />

      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          <StatusBadge tone={allComplete ? 'success' : 'neutral'}>
            {t('progress', { done: doneCount, total: steps.length })}
          </StatusBadge>
        }
      />

      {allComplete ? (
        <SetupCompletePublishCard
          isPublished={profile?.published ?? false}
          username={user?.username}
        />
      ) : null}

      <Panel variant="list">
        {steps.map((step) => {
          // Payouts need a verified identity first
          const needsIdentity = step.id === 'payment' && !identityDone;
          const href = needsIdentity ? '/account/identity?redirectTo=billing' : STEP_HREFS[step.id];

          return (
            <PanelRow
              key={step.id}
              className="flex-col items-start py-4 sm:flex-row sm:items-center"
            >
              <div className="flex min-w-0 flex-1 items-start gap-4">
                <span
                  className={cn(
                    'flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-medium',
                    step.completed
                      ? 'bg-eleva-success/10 text-eleva-success'
                      : 'bg-eleva-neutral-900/5 text-eleva-neutral-900/70',
                  )}
                >
                  {step.completed ? <Check className="size-4" aria-hidden /> : step.number}
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-eleva-neutral-900">
                    {t(`steps.${step.id}.title`)}
                  </p>
                  <p className="mt-0.5 text-sm text-eleva-neutral-900/60">
                    {t(`steps.${step.id}.description`)}
                  </p>
                </div>
              </div>
              <div className="shrink-0 pl-12 sm:pl-0">
                {step.completed ? (
                  <StatusBadge tone="success">{t('done')}</StatusBadge>
                ) : (
                  <Button asChild size="sm" variant={needsIdentity ? 'outline' : 'default'}>
                    <Link href={href}>
                      {needsIdentity
                        ? t('steps.payment.identityFirst')
                        : t(`steps.${step.id}.action`)}
                    </Link>
                  </Button>
                )}
              </div>
            </PanelRow>
          );
        })}
      </Panel>
    </PageContainer>
  );
}
