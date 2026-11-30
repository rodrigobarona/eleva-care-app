import { isOwnBlobPath, isOwnBlobUrl } from '@/lib/utils/blob-ownership';
import { describe, expect, it } from '@jest/globals';

describe('blob ownership', () => {
  it('accepts only the user’s own uploads', () => {
    expect(isOwnBlobPath('profiles/user_1-123-me.jpg', 'user_1')).toBe(true);
    expect(isOwnBlobPath('/medical-images/user_1-x.png', 'user_1')).toBe(true);
    expect(isOwnBlobPath('profiles/user_2-123-them.jpg', 'user_1')).toBe(false);
    // Prefix of another id: user_1 must not own user_10's files.
    expect(isOwnBlobPath('profiles/user_10-1.jpg', 'user_1')).toBe(false);
    expect(isOwnBlobPath('categories/user_1-1.jpg', 'user_1')).toBe(false);
  });

  it('checks full URLs and rejects invalid ones', () => {
    const base = 'https://abc.public.blob.vercel-storage.com';
    expect(isOwnBlobUrl(`${base}/profiles/user_1-9-a%20b.jpg`, 'user_1')).toBe(true);
    expect(isOwnBlobUrl(`${base}/profiles/user_2-9.jpg`, 'user_1')).toBe(false);
    expect(isOwnBlobUrl('not a url', 'user_1')).toBe(false);
  });
});
