import { UserRoleManager } from '@/components/features/admin/UserRoleManager';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { listAdminUsers } from '@/server/admin/users';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { requireAdmin } from '../require-admin';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations({
    locale: await getPrivateLocale(),
    namespace: 'app.admin.users',
  });
  return { title: t('metaTitle') };
}

export default async function AdminUsersPage() {
  await requireAdmin();
  const { users, total } = await listAdminUsers();

  return <UserRoleManager users={users} total={total} />;
}
