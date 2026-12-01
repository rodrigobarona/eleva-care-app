'use client';

import { NavMain } from '@/components/layout/sidebar/NavMain';
import { NavSecondary } from '@/components/layout/sidebar/NavSecondary';
import { NavUser } from '@/components/layout/sidebar/NavUser';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/layout/sidebar/sidebar';
import type { SidebarNavItem, SidebarUser } from '@/components/layout/sidebar/types';
import { ElevaMark, ElevaWordmark } from '@/components/shared/brand/ElevaLogo';
import { useIsExpert } from '@/components/shared/providers/AuthorizationProvider';
import { ScrollArea } from '@/components/ui/scroll-area';
import { countCompletedSetupSteps, EXPERT_SETUP_STEPS } from '@/lib/expert-setup-steps';
import { useUser } from '@clerk/nextjs';
import {
  Calendar,
  CheckSquare,
  ExternalLink,
  LifeBuoy,
  Link as LinkIcon,
  Package,
  User,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';

export function AppSidebar({ initialUser }: { initialUser?: SidebarUser }) {
  const t = useTranslations('app.nav');
  const { user, isLoaded } = useUser();
  const isExpert = useIsExpert();
  // Clerk's user once its browser script has loaded; the server's until then.
  const username = isLoaded ? user?.username : initialUser?.username;

  const mainItems: SidebarNavItem[] = [
    {
      title: t('items.events'),
      url: '/booking/events',
      icon: LinkIcon,
      items: [
        { title: t('subItems.allEvents'), url: '/booking/events' },
        { title: t('subItems.newEvent'), url: '/booking/events/new' },
      ],
    },
    {
      title: t('items.packs'),
      url: '/booking/packs',
      icon: Package,
      items: [
        { title: t('subItems.packs'), url: '/booking/packs' },
        { title: t('subItems.newPack'), url: '/booking/packs/new' },
        { title: t('subItems.purchases'), url: '/booking/packs/purchases' },
      ],
    },
    {
      title: t('items.calendar'),
      url: '/booking/schedule',
      icon: Calendar,
      items: [
        { title: t('subItems.weeklyHours'), url: '/booking/schedule#weekly-hours' },
        { title: t('subItems.timeZone'), url: '/booking/schedule#timezone' },
        { title: t('subItems.blockedDates'), url: '/booking/schedule#blocked-dates' },
        { title: t('subItems.bufferTimes'), url: '/booking/schedule/limits#buffer-times' },
        { title: t('subItems.bookingRules'), url: '/booking/schedule/limits#booking-rules' },
        { title: t('subItems.bookingWindow'), url: '/booking/schedule/limits#booking-window' },
        {
          title: t('subItems.bookingRequests'),
          url: '/booking/schedule/limits#booking-requests',
        },
      ],
    },
    {
      title: t('items.profile'),
      url: '/booking/expert',
      icon: User,
    },
  ];

  // Setup sits with the secondary links; while unfinished it shows progress.
  const setupTotal = EXPERT_SETUP_STEPS.length;
  const setupDone = isLoaded ? countCompletedSetupSteps(user?.unsafeMetadata?.expertSetup) : null;
  const setupInProgress = setupDone !== null && setupDone < setupTotal;

  const secondaryItems: SidebarNavItem[] = [
    ...(isExpert
      ? [
          {
            title: t('items.setup'),
            url: '/setup',
            icon: CheckSquare,
            ...(setupInProgress
              ? {
                  badge: `${setupDone}/${setupTotal}`,
                  badgeLabel: t('setupProgress', { done: setupDone, total: setupTotal }),
                }
              : {}),
          },
        ]
      : []),
    // The public profile link needs the expert role and a username.
    ...(isExpert && username
      ? [{ title: t('items.publicProfile'), url: `/${username}`, icon: ExternalLink }]
      : []),
    { title: t('items.help'), url: 'mailto:support@eleva.care', icon: LifeBuoy },
  ];

  return (
    <Sidebar variant="inset" collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <Link href="/" aria-label={t('brand.home')}>
                {/* Wrapped: the button shrinks direct-child SVGs to 16px. */}
                <span className="flex size-8 shrink-0 items-center justify-center">
                  <ElevaMark title="" className="size-8 text-eleva-primary" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col items-start gap-1 text-left leading-none">
                  <ElevaWordmark title="" className="h-[15px] text-sidebar-foreground" />
                  <span className="truncate text-[11px] font-medium uppercase tracking-[0.12em] text-eleva-primary">
                    {t('brand.professional')}
                  </span>
                </div>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent className="overflow-hidden">
        <ScrollArea className="min-h-0 flex-1" viewportClassName="scroll-fade">
          <NavMain items={mainItems} />
        </ScrollArea>
        <NavSecondary items={secondaryItems} />
      </SidebarContent>
      <SidebarFooter>
        <NavUser initialUser={initialUser} />
      </SidebarFooter>
    </Sidebar>
  );
}
