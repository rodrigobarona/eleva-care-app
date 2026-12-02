import {
  BadgeCheck,
  Banknote,
  Bell,
  CreditCard,
  Gift,
  type LucideIcon,
  ReceiptText,
  Shield,
  Tags,
  UserRound,
  Users,
} from 'lucide-react';

/**
 * Account settings and administration links, shared by the settings sidebar
 * and the user menu so both list the same pages, in the same order, with the
 * same names and icons. Labels are keys of `app.nav.items`.
 */
export type AccountNavItem = {
  href: string;
  labelKey:
    | 'personalInformation'
    | 'security'
    | 'notifications'
    | 'billing'
    | 'identity'
    | 'users'
    | 'categories'
    | 'payments'
    | 'invoices'
    | 'campaigns';
  icon: LucideIcon;
  /** Only experts get paid and verify their identity. */
  expertOnly?: boolean;
};

export const ACCOUNT_NAV: readonly AccountNavItem[] = [
  { href: '/account', labelKey: 'personalInformation', icon: UserRound },
  { href: '/account/security', labelKey: 'security', icon: Shield },
  { href: '/account/notifications', labelKey: 'notifications', icon: Bell },
  { href: '/account/billing', labelKey: 'billing', icon: CreditCard, expertOnly: true },
  { href: '/account/identity', labelKey: 'identity', icon: BadgeCheck, expertOnly: true },
];

export const ADMIN_NAV: readonly AccountNavItem[] = [
  { href: '/admin/users', labelKey: 'users', icon: Users },
  { href: '/admin/categories', labelKey: 'categories', icon: Tags },
  { href: '/admin/payments', labelKey: 'payments', icon: Banknote },
  { href: '/admin/invoices', labelKey: 'invoices', icon: ReceiptText },
  { href: '/admin/campaigns', labelKey: 'campaigns', icon: Gift },
];

export const EXPERT_ROLES = ['community_expert', 'top_expert'] as const;
export const ADMIN_ROLES = ['admin', 'superadmin'] as const;
