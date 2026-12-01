import { PacksList } from '@/components/features/booking/PacksList';
import { PageContainer } from '@/components/shared/page';
import { db } from '@/drizzle/db';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { auth } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';

import { PacksHeader } from './_components/PacksHeader';

export default async function PacksPage() {
  const { userId } = await auth();

  if (!userId) {
    redirect(process.env.NEXT_PUBLIC_CLERK_UNAUTHORIZED_URL || '/');
  }

  const [locale, packs] = await Promise.all([
    getPrivateLocale(),
    db.query.SessionPackTable.findMany({
      where: ({ clerkUserId }, { eq }) => eq(clerkUserId, userId),
      with: {
        event: {
          columns: { name: true, slug: true },
        },
      },
      orderBy: ({ createdAt }, { desc }) => desc(createdAt),
    }),
  ]);

  return (
    <PageContainer>
      <PacksHeader locale={locale} />
      <PacksList initialPacks={packs} />
    </PageContainer>
  );
}
