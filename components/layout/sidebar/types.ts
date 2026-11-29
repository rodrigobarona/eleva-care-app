/** What the server knows about the signed-in user, for the sidebar's first render. */
export interface SidebarUser {
  username: string | null;
  fullName: string;
  firstName: string | null;
  lastName: string | null;
  imageUrl: string;
  email: string | null;
}
