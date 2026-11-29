import {
  AuthorizationProvider,
  RequireRole,
} from '@/components/shared/providers/AuthorizationProvider';
import { normalizeRoles } from '@/lib/auth/roles';
import { useUser } from '@clerk/nextjs';
import { render, screen } from '@testing-library/react';

jest.mock('@clerk/nextjs', () => ({ useUser: jest.fn() }));
const mockUseUser = useUser as unknown as jest.Mock;

const ExpertMenu = () => (
  <RequireRole roles={['community_expert', 'top_expert']}>
    <span>Expert menu</span>
  </RequireRole>
);

describe('normalizeRoles', () => {
  it('reads Clerk role metadata as a list, defaulting to user', () => {
    expect(normalizeRoles(['user', 'top_expert'])).toEqual(['user', 'top_expert']);
    expect(normalizeRoles('admin')).toEqual(['admin']);
    expect(normalizeRoles(undefined)).toEqual(['user']);
    expect(normalizeRoles('')).toEqual(['user']);
  });
});

describe('AuthorizationProvider initialRoles', () => {
  it('shows role-gated UI from the server roles before Clerk has loaded', () => {
    mockUseUser.mockReturnValue({ isLoaded: false, isSignedIn: undefined, user: undefined });
    render(
      <AuthorizationProvider initialRoles={['user', 'top_expert']}>
        <ExpertMenu />
      </AuthorizationProvider>,
    );
    expect(screen.getByText('Expert menu')).toBeTruthy();
  });

  it('hides it until Clerk loads when the server had no roles (previous behaviour)', () => {
    mockUseUser.mockReturnValue({ isLoaded: false, isSignedIn: undefined, user: undefined });
    render(
      <AuthorizationProvider>
        <ExpertMenu />
      </AuthorizationProvider>,
    );
    expect(screen.queryByText('Expert menu')).toBeNull();
  });

  it("follows Clerk's live roles once loaded", () => {
    mockUseUser.mockReturnValue({
      isLoaded: true,
      isSignedIn: true,
      user: { publicMetadata: { role: ['user'] } },
    });
    render(
      <AuthorizationProvider initialRoles={['user', 'top_expert']}>
        <ExpertMenu />
      </AuthorizationProvider>,
    );
    expect(screen.queryByText('Expert menu')).toBeNull();
  });
});

describe('RequireRole redirectTo', () => {
  it('waits for Clerk before redirecting, even with server roles', () => {
    mockUseUser.mockReturnValue({ isLoaded: false, isSignedIn: undefined, user: undefined });
    render(
      <AuthorizationProvider initialRoles={['user']}>
        <RequireRole roles={['admin']} redirectTo="/unauthorized">
          <span>Admin</span>
        </RequireRole>
      </AuthorizationProvider>,
    );
    expect(screen.queryByText('Admin')).toBeNull();
  });
});
