import { isClerkAPIResponseError } from '@clerk/nextjs/errors';
import { createClerkClient } from '@clerk/nextjs/server';

/** True when Clerk answered 404: the user no longer exists in Clerk. */
export function isClerkUserNotFound(error: unknown): boolean {
  return isClerkAPIResponseError(error) && error.status === 404;
}

export type GoogleAccessTokenResult =
  | { status: 'ok'; token: string }
  | { status: 'no_token' }
  | { status: 'user_not_found' }
  /** Clerk refused the token (4xx other than 404/429), e.g. a revoked Google grant. */
  | { status: 'refused'; error: unknown }
  /** Temporary failure: rate limit, Clerk 5xx, network. */
  | { status: 'error'; error: unknown };

/**
 * Like `getGoogleAccessToken`, but says why there is no token, for callers
 * that handle each case (the keep-alive cron). Never throws.
 */
export async function fetchGoogleAccessToken(
  clerkUserId: string,
): Promise<GoogleAccessTokenResult> {
  try {
    const clerk = createClerkClient({
      secretKey: process.env.CLERK_SECRET_KEY,
    });
    const tokenResponse = await clerk.users.getUserOauthAccessToken(clerkUserId, 'google');
    const token = tokenResponse.data[0]?.token;
    return token ? { status: 'ok', token } : { status: 'no_token' };
  } catch (error) {
    if (isClerkUserNotFound(error)) return { status: 'user_not_found' };
    if (
      isClerkAPIResponseError(error) &&
      error.status >= 400 &&
      error.status < 500 &&
      error.status !== 429
    ) {
      return { status: 'refused', error };
    }
    return { status: 'error', error };
  }
}

/**
 * Retrieves a fresh Google OAuth access token for a Clerk user.
 *
 * Clerk automatically refreshes the access token using the stored refresh token
 * when getUserOauthAccessToken() is called. No manual refresh logic is needed.
 *
 * @param clerkUserId - Clerk user ID to get the token for
 * @returns OAuth access token string, or null if unavailable
 */
export async function getGoogleAccessToken(clerkUserId: string): Promise<string | null> {
  const result = await fetchGoogleAccessToken(clerkUserId);
  if (result.status === 'ok') return result.token;
  if (result.status === 'user_not_found') {
    console.warn(`[getGoogleAccessToken] Clerk user not found: ${clerkUserId}`);
  } else if (result.status === 'refused' || result.status === 'error') {
    console.error('[getGoogleAccessToken] Error:', result.error);
  }
  return null;
}

export async function hasValidGoogleToken(clerkUserId: string): Promise<boolean> {
  try {
    const token = await getGoogleAccessToken(clerkUserId);
    return !!token;
  } catch {
    return false;
  }
}
