import { redirect } from 'next/navigation';

/** `/admin` has no page of its own: open the first tab. */
export default function AdminPage() {
  redirect('/admin/users');
}
