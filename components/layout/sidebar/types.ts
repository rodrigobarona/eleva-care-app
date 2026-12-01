import type { LucideIcon } from 'lucide-react';

/** What the server knows about the signed-in user, for the sidebar's first render. */
export interface SidebarUser {
  username: string | null;
  fullName: string;
  firstName: string | null;
  lastName: string | null;
  imageUrl: string;
  email: string | null;
}

/** A sidebar link, optionally with shortcuts shown in its "more" menu. */
export interface SidebarNavItem {
  title: string;
  url: string;
  icon: LucideIcon;
  items?: {
    title: string;
    url: string;
  }[];
}
