import { isAdmin } from '@/lib/auth/roles.server';
import { auth } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import 'server-only';

/**
 * Sends anyone who isn't an admin away. Called by the admin layout and again
 * by each page before it loads data (a page can be rendered without its
 * layout on client navigations); cached per request.
 */
export const requireAdmin = cache(async (): Promise<string> => {
  const { userId } = await auth();

  if (!userId) {
    redirect(`${process.env.NEXT_PUBLIC_CLERK_UNAUTHORIZED_URL}`);
  }

  if (!(await isAdmin())) {
    redirect(`${process.env.NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL}`);
  }

  return userId;
});
