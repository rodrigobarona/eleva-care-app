import { db } from '@/drizzle/db';
import { ProfileTable } from '@/drizzle/schema';
import { eq } from 'drizzle-orm';
import { cache } from 'react';
import 'server-only';

/**
 * One expert profile (with its categories), read at most once per request.
 *
 * A public profile view used to read the same `profiles` row five times
 * (layout access check, generateMetadata, share-card data, ProfileAccessControl,
 * ProfileInfo). React's `cache` dedupes those calls within one server request,
 * including between generateMetadata and the page, so Neon sees one query.
 *
 * Request-scoped only: there is no cross-request staleness to invalidate.
 */
export const getProfileByClerkUserId = cache(async (clerkUserId: string) => {
  return db.query.ProfileTable.findFirst({
    where: eq(ProfileTable.clerkUserId, clerkUserId),
    with: { primaryCategory: true, secondaryCategory: true },
  });
});
