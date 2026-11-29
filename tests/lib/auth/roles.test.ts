import { isAdminRole, isExpertRole, isValidRoleList, normalizeRoles } from '@/lib/auth/roles';
import { getAuthorizedExpertId, RoleUpdateError, updateUserRole } from '@/lib/auth/roles.server';
import { getCachedUserById } from '@/lib/cache/clerk-cache';
import { auth, clerkClient } from '@clerk/nextjs/server';

jest.mock('@/lib/cache/clerk-cache', () => ({ getCachedUserById: jest.fn() }));
jest.mock('@/lib/cache/clerk-cache-utils', () => ({ invalidateUserCache: jest.fn() }));

const mockGetCachedUserById = getCachedUserById as unknown as jest.Mock;
const mockAuth = auth as unknown as jest.Mock;

const usersById: Record<string, { publicMetadata: Record<string, unknown> }> = {};
const withUsers = (users: Record<string, unknown>) => {
  for (const key of Object.keys(usersById)) delete usersById[key];
  for (const [id, role] of Object.entries(users)) {
    usersById[id] = { publicMetadata: role === undefined ? {} : { role } };
  }
};

let updateUserMetadata: jest.Mock;
let updateUser: jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth.mockResolvedValue({ userId: 'actor' });
  mockGetCachedUserById.mockImplementation((async (id: string) => usersById[id] ?? null) as never);
  updateUserMetadata = jest.fn().mockResolvedValue({});
  updateUser = jest.fn().mockResolvedValue({});
  (clerkClient as unknown as jest.Mock).mockReturnValue({
    users: {
      updateUserMetadata,
      updateUser,
      getUser: jest.fn().mockRejectedValue(new Error('nf')),
    },
  });
});

describe('role predicates', () => {
  it('treat the stored list, a single string and no role the same way everywhere', () => {
    expect(normalizeRoles(['user', 'top_expert'])).toEqual(['user', 'top_expert']);
    expect(isExpertRole(['user', 'top_expert'])).toBe(true);
    expect(isExpertRole('community_expert')).toBe(true);
    expect(isExpertRole(['admin'])).toBe(false); // admins aren't experts by default
    expect(isExpertRole('expert')).toBe(false); // not a real role
    expect(isExpertRole(undefined)).toBe(false);
    expect(isAdminRole(['admin', 'top_expert'])).toBe(true);
    expect(isAdminRole('superadmin')).toBe(true);
    expect(isAdminRole(['user'])).toBe(false);
    // Hand-edited casing is read like the proxy reads it
    expect(isExpertRole(['Top_Expert'])).toBe(true);
    expect(normalizeRoles(['', 'Admin'])).toEqual(['admin']);
  });

  it('accept only known role names', () => {
    expect(isValidRoleList(['user', 'top_expert'])).toBe(true);
    expect(isValidRoleList(['god'])).toBe(false);
    expect(isValidRoleList([])).toBe(false);
    expect(isValidRoleList('admin')).toBe(false);
  });
});

describe('getAuthorizedExpertId', () => {
  it('returns the signed-in expert, and null for anyone else', async () => {
    withUsers({ actor: ['user', 'top_expert'] });
    await expect(getAuthorizedExpertId()).resolves.toBe('actor');

    withUsers({ actor: ['user'] });
    await expect(getAuthorizedExpertId()).resolves.toBeNull();

    withUsers({ actor: undefined });
    await expect(getAuthorizedExpertId()).resolves.toBeNull();

    mockAuth.mockResolvedValue({ userId: null });
    await expect(getAuthorizedExpertId()).resolves.toBeNull();
  });
});

describe('updateUserRole', () => {
  it('changes only the role and keeps the rest of the public metadata', async () => {
    withUsers({ actor: ['admin', 'top_expert'], target: ['user'] });

    await updateUserRole('target', ['user', 'community_expert']);

    expect(updateUserMetadata).toHaveBeenCalledWith('target', {
      publicMetadata: { role: ['user', 'community_expert'] },
    });
    expect(updateUser).not.toHaveBeenCalled();
  });

  it.each([
    ['a non-admin', { actor: ['user', 'top_expert'], target: ['user'] }, ['top_expert'], 403],
    ['an unknown role', { actor: ['admin'], target: ['user'] }, ['god'], 400],
    ['an admin granting superadmin', { actor: ['admin'], target: ['user'] }, ['superadmin'], 403],
    [
      "an admin changing a superadmin's roles",
      { actor: ['admin'], target: ['superadmin'] },
      ['user'],
      403,
    ],
    ['a missing target', { actor: ['admin'] }, ['user'], 404],
  ])('refuses %s', async (_case, users, roles, status) => {
    withUsers(users);

    const error = await updateUserRole('target', roles as never).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(RoleUpdateError);
    expect((error as RoleUpdateError).status).toBe(status);
    expect(updateUserMetadata).not.toHaveBeenCalled();
  });

  it('lets a superadmin manage superadmins', async () => {
    withUsers({ actor: ['superadmin'], target: ['superadmin'] });
    await updateUserRole('target', ['admin']);
    expect(updateUserMetadata).toHaveBeenCalledWith('target', {
      publicMetadata: { role: ['admin'] },
    });
  });

  it('refuses a superadmin removing their own superadmin role', async () => {
    withUsers({ actor: ['superadmin'] });
    const error = await updateUserRole('actor', ['admin']).catch((e: unknown) => e);
    expect((error as RoleUpdateError).status).toBe(403);
    expect(updateUserMetadata).not.toHaveBeenCalled();
  });
});
