import { PageContainer, PageHeader, SettingsSkeleton } from '@/components/shared/page';
import { getMinimumPayoutDelay, STRIPE_CONFIG } from '@/config/stripe';
import { isExpert } from '@/lib/auth/roles.server';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { getBillingData } from '@/server/billing';
import { auth } from '@clerk/nextjs/server';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';

import { BillingPageClient } from './billing-client';

// Force dynamic rendering to prevent static prerendering without Clerk credentials
export const dynamic = 'force-dynamic';

async function BillingContent({ clerkUserId }: { clerkUserId: string }) {
  const data = await getBillingData(clerkUserId);

  // Rendered by app/(private)/error.tsx, which offers a retry.
  if (!data) {
    throw new Error('Billing data unavailable: user synchronization failed');
  }

  // The payment step is marked by the Stripe account webhook, not here:
  // revalidatePath isn't allowed while a page renders.
  return (
    <BillingPageClient
      dbUser={{
        id: data.user.id,
        stripeConnectAccountId: data.user.stripeConnectAccountId,
        stripeIdentityVerified: data.user.stripeIdentityVerified,
      }}
      accountStatus={data.accountStatus}
      email={data.user.email}
      country={data.user.country}
      payoutDelayDays={getMinimumPayoutDelay(data.user.country)}
      platformFeeRate={STRIPE_CONFIG.PLATFORM_FEE_PERCENTAGE}
    />
  );
}

export default async function BillingPage() {
  const { userId } = await auth();

  // Check if user has expert role, redirect to unauthorized if not
  if (!userId || !(await isExpert())) {
    return redirect(`${process.env.NEXT_PUBLIC_CLERK_UNAUTHORIZED_URL}`);
  }

  const locale = await getPrivateLocale();
  const t = await getTranslations({ locale, namespace: 'app.billing.billing' });

  return (
    <PageContainer>
      <PageHeader title={t('title')} description={t('description')} />
      {/* Stripe is the slow part: the header shows first. */}
      <Suspense fallback={<SettingsSkeleton sections={4} />}>
        <BillingContent clerkUserId={userId} />
      </Suspense>
    </PageContainer>
  );
}
