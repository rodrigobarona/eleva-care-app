import { NavMainContent } from './NavMainContent';
import type { SidebarNavItem } from './types';

/** The sidebar's main navigation (the app menu and the account/admin menu). */
export function NavMain({ items }: { items: SidebarNavItem[] }) {
  return <NavMainContent items={items} />;
}
