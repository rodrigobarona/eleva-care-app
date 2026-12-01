import { PageHeader, PageTabs } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { PackagePlus } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';

/** Title, "New pack" action and Packs / Purchases tabs shared by both list pages. */
export async function PacksHeader({ locale }: { locale: string }) {
  const t = await getTranslations({ locale, namespace: 'app.packs' });

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          <Button asChild>
            <Link href="/booking/packs/new">
              <PackagePlus aria-hidden />
              {t('newPack')}
            </Link>
          </Button>
        }
      />
      <PageTabs
        label={t('tabs.label')}
        tabs={[
          { label: t('tabs.packs'), href: '/booking/packs' },
          { label: t('tabs.purchases'), href: '/booking/packs/purchases' },
        ]}
      />
    </>
  );
}
