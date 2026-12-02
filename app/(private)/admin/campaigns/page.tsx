import { ErrorState } from '@/components/shared/page';
import { CHRISTMAS_2026 } from '@/lib/campaigns/christmas-2026';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { getIntlLocale } from '@/lib/i18n/utils';
import { loadChristmasCampaign } from '@/server/campaigns/christmas-2026';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { requireAdmin } from '../require-admin';
import { ChristmasCampaignClient } from './christmas-campaign-client';

/** "Send to all" runs as a server action of this page: up to ~500 emails at 2 per second. */
export const maxDuration = 300;
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations({
    locale: await getPrivateLocale(),
    namespace: 'app.admin.campaigns',
  });
  return { title: t('metaTitle') };
}

export default async function AdminCampaignsPage() {
  await requireAdmin();
  const locale = await getPrivateLocale();
  const t = await getTranslations({ locale, namespace: 'app.admin.campaigns' });

  const result = await loadChristmasCampaign().then(
    (data) => ({ data, error: null }),
    (error: unknown) => ({ data: null, error }),
  );
  if (!result.data) {
    console.error('Error loading the Christmas campaign:', result.error);
    return <ErrorState title={t('loadError')} />;
  }

  const plannedSend = new Intl.DateTimeFormat(getIntlLocale(locale), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: CHRISTMAS_2026.plannedSendTimeZone,
  }).format(CHRISTMAS_2026.plannedSendAt);

  return <ChristmasCampaignClient data={result.data} plannedSend={plannedSend} />;
}
