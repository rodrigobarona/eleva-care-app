'use client';

import {
  EmptyState,
  ListSkeleton,
  Panel,
  PanelRow,
  SettingsSection,
  StatusBadge,
} from '@/components/shared/page';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { getIntlLocale } from '@/lib/i18n/utils';
import { useSession, useUser } from '@clerk/nextjs';
import type { SessionWithActivitiesResource } from '@clerk/types';
import { Laptop, Smartphone } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

type DevicesSectionProps = {
  /** Change it to load the sessions again (e.g. after a password change). */
  refreshKey?: number;
};

/** Sessions signed in to the account, loaded on mount and on `refreshKey` change. */
export function DevicesSection({ refreshKey = 0 }: DevicesSectionProps) {
  const t = useTranslations('app.account.security.devices');
  const locale = getIntlLocale(useLocale());
  const { user } = useUser();
  const { session } = useSession();
  const [sessions, setSessions] = useState<SessionWithActivitiesResource[] | null>(null);

  // The Clerk user object changes identity on every reload; read it through a
  // ref so the sessions load only on mount and on an explicit refresh.
  const userRef = useRef(user);
  userRef.current = user;
  const errorTitle = t('loadError');

  useEffect(() => {
    let cancelled = false;
    const currentUser = userRef.current;
    if (!currentUser) return;

    currentUser
      .getSessions()
      .then((result) => {
        if (!cancelled) setSessions(result);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setSessions([]);
        toast.error(errorTitle, {
          description: error instanceof Error ? error.message : undefined,
        });
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load on mount and on refreshKey only
  }, [refreshKey]);

  const timeFormat = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' });
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });

  function formatLastSeen(date: Date) {
    const now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const time = timeFormat.format(date);

    if (date.toDateString() === now.toDateString()) return t('today', { time });
    if (date.toDateString() === yesterday.toDateString()) return t('yesterday', { time });
    return t('onDate', { date: dateFormat.format(date), time });
  }

  const devices = (sessions ?? [])
    .filter((item, index, all) => all.findIndex((other) => other.id === item.id) === index)
    .map((item) => {
      const activity = item.latestActivity;
      const city = activity?.city || '';
      const country = activity?.country || '';
      return {
        id: item.id,
        name: [activity?.browserName || t('unknownBrowser'), activity?.deviceType || '']
          .join(' ')
          .trim(),
        isMobile: Boolean(activity?.isMobile),
        lastSeen: formatLastSeen(new Date(item.lastActiveAt)),
        isCurrent: item.id === session?.id,
        location: city && country ? `${city}, ${country}` : city || country || t('unknownLocation'),
        ip: activity?.ipAddress || t('unknownIp'),
      };
    });

  return (
    <SettingsSection id="devices" title={t('title')} description={t('description')}>
      {sessions === null ? (
        <ListSkeleton rows={2} />
      ) : devices.length === 0 ? (
        <Panel variant="list">
          <EmptyState variant="inline" title={t('empty')} />
        </Panel>
      ) : (
        <Panel variant="list">
          {devices.map((device) => {
            const Icon = device.isMobile ? Smartphone : Laptop;
            return (
              <PanelRow key={device.id} className="items-start py-4">
                <Icon className="mt-0.5 size-4 shrink-0 text-eleva-neutral-900/50" aria-hidden />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium text-eleva-neutral-900">{device.name}</p>
                    {device.isCurrent ? (
                      <StatusBadge tone="success" dot>
                        {t('current')}
                      </StatusBadge>
                    ) : null}
                  </div>
                  <p className="text-sm text-eleva-neutral-900/60">{device.lastSeen}</p>
                  <Popover>
                    <PopoverTrigger className="text-sm text-eleva-neutral-900/60 underline decoration-dotted">
                      {device.location}
                    </PopoverTrigger>
                    <PopoverContent className="w-auto">
                      <p className="text-sm">{t('ip', { ip: device.ip })}</p>
                    </PopoverContent>
                  </Popover>
                </div>
              </PanelRow>
            );
          })}
        </Panel>
      )}
    </SettingsSection>
  );
}
