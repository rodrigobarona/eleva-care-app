'use client';

import { DataTable } from '@/components/shared/data-table/DataTable';
import { EmptyState, StatusBadge } from '@/components/shared/page';
import { useAuthorization } from '@/components/shared/providers/AuthorizationProvider';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ROLES, updateUserRole, type UserRole } from '@/lib/auth/roles';
import { cn } from '@/lib/utils';
import type { ApiUser } from '@/types/api';
import type { ColumnDef } from '@tanstack/react-table';
import { ChevronsUpDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import { toast } from 'sonner';

function rolesOf(user: ApiUser): UserRole[] {
  return Array.isArray(user.role) ? user.role : [user.role];
}

/** The roles popover of one user row. */
function RoleSelector({ user, isSuperAdmin }: { user: ApiUser; isSuperAdmin: boolean }) {
  const t = useTranslations('app.admin.users');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [selectedRoles, setSelectedRoles] = useState<UserRole[]>(() => rolesOf(user));
  const [isPending, startTransition] = useTransition();

  const handleSelectRole = (role: UserRole) => {
    setSelectedRoles((current) => {
      const isSelected = current.includes(role);
      // Deselecting the last role leaves "user" as the minimum.
      if (isSelected && current.length === 1) return ['user'];
      return isSelected ? current.filter((r) => r !== role) : [...current, role];
    });
  };

  const handleApply = () => {
    startTransition(async () => {
      try {
        await updateUserRole(user.id, selectedRoles);
        toast.success(t('updated', { roles: selectedRoles.join(', ') }));
        setOpen(false);
        router.refresh();
      } catch (error) {
        console.error('Failed to update roles:', error);
        toast.error(t('updateError'), {
          description: error instanceof Error ? error.message : undefined,
        });
        setSelectedRoles(rolesOf(user));
      }
    });
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          aria-expanded={open}
          aria-label={t('selectRoles')}
          className="h-auto min-h-9 w-[220px] justify-between py-1.5"
          disabled={isPending}
        >
          <span className="flex min-w-0 flex-wrap gap-1">
            {selectedRoles.map((role) => (
              <StatusBadge key={role} tone="neutral">
                {role}
              </StatusBadge>
            ))}
          </span>
          <ChevronsUpDown className="size-4 opacity-50" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[240px] p-0">
        <div className="border-b border-eleva-neutral-200 px-3 py-2">
          <p className="text-sm font-medium text-eleva-neutral-900">{t('selectRoles')}</p>
        </div>
        <div className="max-h-[300px] overflow-auto py-1">
          {ROLES.map((role) => {
            const locked = role === 'superadmin' && !isSuperAdmin;
            return (
              <label
                key={role}
                htmlFor={`role-${user.id}-${role}`}
                className={cn(
                  'flex cursor-pointer items-center gap-2 px-3 py-2 text-sm hover:bg-eleva-neutral-900/5',
                  locked && 'cursor-not-allowed opacity-50',
                )}
              >
                <Checkbox
                  id={`role-${user.id}-${role}`}
                  checked={selectedRoles.includes(role)}
                  disabled={locked || isPending}
                  onCheckedChange={() => {
                    if (!locked) handleSelectRole(role);
                  }}
                />
                <span className="flex-1">
                  {role}
                  {locked ? (
                    <span className="block text-xs text-eleva-neutral-900/60">
                      {t('requiresSuperadmin')}
                    </span>
                  ) : null}
                </span>
              </label>
            );
          })}
        </div>
        <div className="flex justify-end border-t border-eleva-neutral-200 p-2">
          <Button size="sm" onClick={handleApply} loading={isPending}>
            {isPending ? t('applying') : t('apply')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function UserRoleManager({ users, total }: { users: ApiUser[]; total: number }) {
  const t = useTranslations('app.admin.users');
  const { roles: currentUserRoles } = useAuthorization();
  const isSuperAdmin = currentUserRoles.includes('superadmin');

  const columns = useMemo<ColumnDef<ApiUser>[]>(
    () => [
      { accessorKey: 'email', header: t('columns.email') },
      { accessorKey: 'name', header: t('columns.name') },
      {
        id: 'role',
        header: t('columns.roles'),
        // Keyed by the saved roles so a refresh after a change resets the row.
        cell: ({ row }) => (
          <RoleSelector
            key={`${row.original.id}:${rolesOf(row.original).join(',')}`}
            user={row.original}
            isSuperAdmin={isSuperAdmin}
          />
        ),
      },
    ],
    [t, isSuperAdmin],
  );

  return (
    <div className="space-y-3">
      <DataTable
        columns={columns}
        data={users}
        emptyState={<EmptyState variant="inline" title={t('empty')} />}
      />
      {total > users.length ? (
        <p className="text-xs text-eleva-neutral-900/60">
          {t('showing', { count: users.length, total })}
        </p>
      ) : null}
    </div>
  );
}
