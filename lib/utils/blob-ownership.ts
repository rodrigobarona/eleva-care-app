/**
 * Uploaded files a user owns: the upload route stores them as
 * `<folder>/<userId>-…` (see app/api/upload/route.ts), so a user may only
 * replace or delete paths with their own prefix.
 */
export const USER_UPLOAD_FOLDERS = ['profiles', 'medical-images'] as const;

export function isOwnBlobPath(pathname: string, userId: string) {
  const path = pathname.replace(/^\/+/, '');
  return USER_UPLOAD_FOLDERS.some((folder) => path.startsWith(`${folder}/${userId}-`));
}

/** Same check for a full blob URL; false for anything that isn't a valid URL. */
export function isOwnBlobUrl(url: string, userId: string) {
  try {
    return isOwnBlobPath(decodeURIComponent(new URL(url).pathname), userId);
  } catch {
    return false;
  }
}
