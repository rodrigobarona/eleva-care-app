import { IntlProvider } from '@/app/providers';
import { AppBreadcrumb } from '@/components/layout/sidebar/AppBreadcrumb';
import { AppSidebar } from '@/components/layout/sidebar/AppSidebar';
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/layout/sidebar/sidebar';
import type { SidebarUser } from '@/components/layout/sidebar/types';
import { AuthorizationProvider } from '@/components/shared/providers/AuthorizationProvider';
import { Separator } from '@/components/ui/separator';
import { normalizeRoles } from '@/lib/auth/roles';
import { getCachedUserById } from '@/lib/cache/clerk-cache';
import { defaultLocale } from '@/lib/i18n/routing';
import { auth } from '@clerk/nextjs/server';
import { getMessages, getTimeZone } from 'next-intl/server';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';

/**
 * The sidebar only needs the user to render its menu on the server; never let
 * a slow Clerk API call (cache miss) hold back the whole private app.
 */
const SIDEBAR_USER_TIMEOUT_MS = 300;

function getSidebarUserWithin(userId: string, ms: number) {
  return Promise.race([
    getCachedUserById(userId).catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), ms)),
  ]);
}

interface PrivateLayoutProps {
  children: ReactNode;
}

export default async function PrivateLayout({ children }: PrivateLayoutProps) {
  const { userId } = await auth();

  if (!userId) {
    redirect(`${process.env.NEXT_PUBLIC_CLERK_UNAUTHORIZED_URL}`);
  }

  // Get locale from cookie or use default
  const cookieStore = await cookies();
  const locale = cookieStore.get('ELEVA_LOCALE')?.value || defaultLocale;

  // Load messages for the detected locale, and the user (Redis-cached) so the
  // sidebar's role-gated menu renders on the server, not after Clerk loads.
  const [messages, timeZone, user] = await Promise.all([
    getMessages({ locale }),
    getTimeZone({ locale }),
    getSidebarUserWithin(userId, SIDEBAR_USER_TIMEOUT_MS),
  ]);

  // Without the user (slow or failed lookup) the sidebar waits for Clerk's
  // browser script as before.
  const initialRoles = user ? normalizeRoles(user.publicMetadata?.role) : undefined;
  const sidebarUser: SidebarUser | undefined = user
    ? {
        username: user.username,
        // Cached users are plain JSON: Clerk's getters (fullName,
        // primaryEmailAddress) aren't there.
        fullName: [user.firstName, user.lastName].filter(Boolean).join(' '),
        firstName: user.firstName,
        lastName: user.lastName,
        imageUrl: user.imageUrl,
        email:
          user.emailAddresses?.find((address) => address.id === user.primaryEmailAddressId)
            ?.emailAddress ?? null,
      }
    : undefined;

  return (
    <IntlProvider locale={locale} messages={messages} timeZone={timeZone}>
      <AuthorizationProvider initialRoles={initialRoles}>
        <SidebarProvider>
          <AppSidebar initialUser={sidebarUser} />
          <SidebarInset>
            <header className="flex h-16 shrink-0 items-center gap-2 rounded-t-xl bg-white">
              <div className="flex items-center gap-2 px-4">
                <SidebarTrigger className="-ml-1" />
                <Separator orientation="vertical" className="mr-2 h-4" />
                <AppBreadcrumb />
              </div>
            </header>
            <div className="flex flex-1 flex-col gap-4 overflow-y-auto rounded-b-xl bg-white p-4 pt-0">
              {children}
            </div>
          </SidebarInset>
        </SidebarProvider>
      </AuthorizationProvider>
    </IntlProvider>
  );
}
