import { CategoryList } from '@/components/features/categories/CategoryList';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { listCategories } from '@/server/admin/categories';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { requireAdmin } from '../require-admin';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations({
    locale: await getPrivateLocale(),
    namespace: 'app.admin.categories',
  });
  return { title: t('metaTitle') };
}

export default async function CategoriesPage() {
  await requireAdmin();
  const categories = await listCategories();

  return <CategoryList initialCategories={categories} />;
}
