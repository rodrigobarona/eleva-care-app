import { EmptyState, PageContainer } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { FileQuestion } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';

/** `notFound()` in a private page (e.g. a deleted event) lands here, inside the app. */
export default async function PrivateNotFound() {
  const locale = await getPrivateLocale();
  const t = await getTranslations({ locale, namespace: 'app.common.notFound' });

  return (
    <PageContainer>
      <EmptyState
        icon={FileQuestion}
        title={t('title')}
        description={t('description')}
        action={
          <Button asChild>
            <Link href="/dashboard">{t('backToDashboard')}</Link>
          </Button>
        }
      />
    </PageContainer>
  );
}
