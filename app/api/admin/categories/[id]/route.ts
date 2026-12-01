import { db } from '@/drizzle/db';
import { CategoryTable } from '@/drizzle/schema';
import { hasRole } from '@/lib/auth/roles.server';
import { HOME_EXPERTS_CACHE_TAG } from '@/lib/constants/cache-tags';
import { parseCategoryTranslations } from '@/server/admin/categories';
import { auth } from '@clerk/nextjs/server';
import { eq } from 'drizzle-orm';
import { revalidateTag } from 'next/cache';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

// Helper function to check if user is admin
async function isAdmin(_userId: string) {
  return (await hasRole('admin')) || (await hasRole('superadmin'));
}

export async function PATCH(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  try {
    const params = await props.params;
    const { userId } = await auth();

    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (!(await isAdmin(userId))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const formData = await request.formData();
    const name = formData.get('name') as string;
    const description = formData.get('description') as string;
    const image = formData.get('image') as string;

    if (!name) {
      return NextResponse.json({ error: 'Name is required' }, { status: 400 });
    }

    // The stored translations tell which languages were edited.
    const rawTranslations = formData.get('translations');
    const [existing] = rawTranslations
      ? await db
          .select({ translations: CategoryTable.translations })
          .from(CategoryTable)
          .where(eq(CategoryTable.id, params.id))
          .limit(1)
      : [];
    const parsedTranslations = parseCategoryTranslations(rawTranslations, existing?.translations);
    if (!parsedTranslations.ok) {
      return NextResponse.json({ error: 'Invalid translations' }, { status: 400 });
    }

    const updatedCategory = (await db
      .update(CategoryTable)
      .set({
        name,
        description: description || null,
        image: image || null,
        // Undefined (not sent) leaves the stored translations as they are.
        translations: parsedTranslations.translations,
        updatedAt: new Date(),
      })
      .where(eq(CategoryTable.id, params.id))
      .returning()) as Array<typeof CategoryTable.$inferSelect>;

    if (!updatedCategory.length) {
      return NextResponse.json({ error: 'Category not found' }, { status: 404 });
    }

    // Category names (and translations) are in the cached home experts list.
    revalidateTag(HOME_EXPERTS_CACHE_TAG, { expire: 0 });
    return NextResponse.json(updatedCategory[0]);
  } catch (error) {
    console.error('Error updating category:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Internal Server Error' },
      { status: 500 },
    );
  }
}

export async function DELETE(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  try {
    const params = await props.params;
    const { userId } = await auth();

    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (!(await isAdmin(userId))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // First check if there are any subcategories
    const subcategories = await db
      .select()
      .from(CategoryTable)
      .where(eq(CategoryTable.parentId, params.id));

    if (subcategories.length > 0) {
      return NextResponse.json(
        { error: 'Cannot delete category with subcategories. Delete subcategories first.' },
        { status: 400 },
      );
    }

    const deletedCategory = (await db
      .delete(CategoryTable)
      .where(eq(CategoryTable.id, params.id))
      .returning()) as Array<typeof CategoryTable.$inferSelect>;

    if (!deletedCategory.length) {
      return NextResponse.json({ error: 'Category not found' }, { status: 404 });
    }

    return NextResponse.json(deletedCategory[0]);
  } catch (error) {
    console.error('Error deleting category:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Internal Server Error' },
      { status: 500 },
    );
  }
}

// Make this route handler dynamic
