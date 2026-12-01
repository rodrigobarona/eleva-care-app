import { db } from '@/drizzle/db';
import { CategoryTable } from '@/drizzle/schema';
import 'server-only';

/**
 * Expert categories for the admin page and `/api/admin/categories`. Callers
 * check that the user is an admin first.
 */

export type Category = typeof CategoryTable.$inferSelect;

export async function listCategories(): Promise<Category[]> {
  return db.select().from(CategoryTable);
}
