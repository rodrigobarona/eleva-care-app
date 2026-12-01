'use client';

import {
  type TranslationField,
  TranslationTabs,
} from '@/components/features/forms/TranslationTabs';
import { EmptyState, Panel } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import type {
  CategoryTranslatableField,
  ContentLocale,
  ContentTranslations,
} from '@/lib/i18n/content';
import { cn } from '@/lib/utils';
import {
  ChevronDown,
  ChevronUp,
  FolderTree,
  ImageIcon,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import Image from 'next/image';
import { useId, useRef, useState, useTransition } from 'react';
import { toast } from 'sonner';

type Category = {
  id: string;
  name: string;
  description: string | null;
  image: string | null;
  parentId: string | null;
  translations?: ContentTranslations<CategoryTranslatableField> | null;
  createdAt: Date | string;
  updatedAt: Date | string;
};

type AdminCategoriesTranslator = ReturnType<typeof useTranslations<'app.admin.categories'>>;

const MAX_IMAGE_BYTES = 4.5 * 1024 * 1024;

/** Categories are written in English; clients also see these languages. */
const TRANSLATION_LOCALES: readonly ContentLocale[] = ['pt', 'br', 'es'];

/** Uploads a category image to blob storage; returns its URL or null. */
async function uploadCategoryImage(file: File, t: AdminCategoriesTranslator) {
  if (file.size > MAX_IMAGE_BYTES) {
    toast.error(t('imageTooLarge'), { description: t('imageTooLargeHint') });
    return null;
  }

  try {
    const filename = `${Date.now()}-${file.name}`;
    const response = await fetch(
      `/api/upload?filename=${encodeURIComponent(filename)}&folder=categories`,
      { method: 'POST', body: file },
    );
    if (!response.ok) throw new Error('Failed to upload image');

    const data = await response.json();
    if (!data.success) throw new Error(data.error || 'Failed to upload image');
    return data.url as string;
  } catch (error) {
    console.error('Error uploading image:', error);
    toast.error(t('uploadError'));
    return null;
  }
}

async function deleteCategoryImage(imageUrl: string, t: AdminCategoriesTranslator) {
  try {
    const response = await fetch(`/api/upload?url=${encodeURIComponent(imageUrl)}`, {
      method: 'DELETE',
    });
    if (!response.ok) throw new Error('Failed to delete image');
  } catch (error) {
    console.error('Error deleting image:', error);
    toast.error(t('deleteImageError'));
  }
}

function isBlobImage(url: string | null | undefined): url is string {
  return Boolean(url?.includes('public.blob.vercel-storage.com'));
}

async function errorMessage(response: Response) {
  const text = await response.text();
  try {
    const json = JSON.parse(text);
    return typeof json.error === 'string' ? json.error : text;
  } catch {
    return text;
  }
}

/**
 * The add / edit form. The image is uploaded as soon as it's picked; the
 * form sends its URL in a hidden `image` field.
 */
function CategoryForm({
  category,
  mainCategories,
  onSubmit,
}: {
  category?: Category;
  /** Parent choices; only when adding a category. */
  mainCategories?: Category[];
  /** Resolves true when saved (the dialog then closes). */
  onSubmit: (formData: FormData) => Promise<boolean>;
}) {
  const t = useTranslations('app.admin.categories');
  const id = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [imageUrl, setImageUrl] = useState(category?.image ?? '');
  const [imagePreview, setImagePreview] = useState<string | null>(category?.image ?? null);
  const [isUploading, setIsUploading] = useState(false);
  const [isSaving, startSaving] = useTransition();
  const [translations, setTranslations] = useState<ContentTranslations<CategoryTranslatableField>>(
    category?.translations ?? {},
  );
  const translationFields: TranslationField<CategoryTranslatableField>[] = [
    { name: 'name', label: t('fields.name'), kind: 'input' },
    { name: 'description', label: t('fields.description'), kind: 'textarea' },
  ];

  const handleImageChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onloadend = () => setImagePreview(reader.result as string);
    reader.readAsDataURL(file);

    setIsUploading(true);
    const url = await uploadCategoryImage(file, t);
    setIsUploading(false);

    if (url) {
      setImageUrl(url);
    } else {
      setImagePreview(category?.image ?? null);
      setImageUrl(category?.image ?? '');
    }
    event.target.value = '';
  };

  const handleRemoveImage = () => {
    setImagePreview(null);
    setImageUrl('');
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        startSaving(async () => {
          await onSubmit(formData);
        });
      }}
      className="space-y-4"
    >
      <div className="space-y-2">
        <Label htmlFor={`${id}-name`}>{t('fields.name')}</Label>
        <Input
          id={`${id}-name`}
          name="name"
          defaultValue={category?.name}
          required
          lang="en"
          aria-describedby={`${id}-original-hint`}
        />
        <p id={`${id}-original-hint`} className="text-xs text-eleva-neutral-900/60">
          {t('fields.originalHint')}
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-description`}>{t('fields.description')}</Label>
        <Textarea
          id={`${id}-description`}
          name="description"
          defaultValue={category?.description ?? ''}
          lang="en"
        />
      </div>
      <input type="hidden" name="translations" value={JSON.stringify(translations)} />
      <TranslationTabs
        locales={TRANSLATION_LOCALES}
        fields={translationFields}
        value={translations}
        onChange={setTranslations}
        original={{ name: category?.name, description: category?.description }}
        disabled={isSaving}
      />
      <div className="space-y-2">
        <Label htmlFor={`${id}-upload`}>{t('fields.image')}</Label>
        <input
          ref={fileInputRef}
          id={`${id}-upload`}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={handleImageChange}
        />
        <input type="hidden" name="image" value={imageUrl} />
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => fileInputRef.current?.click()}
            loading={isUploading}
          >
            {!isUploading ? <ImageIcon aria-hidden /> : null}
            {isUploading ? t('uploading') : t('uploadImage')}
          </Button>
          {imagePreview ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={handleRemoveImage}
              aria-label={t('removeImage')}
            >
              <X aria-hidden />
            </Button>
          ) : null}
        </div>
        {imagePreview ? (
          <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-eleva-neutral-200">
            <Image src={imagePreview} alt={t('imagePreview')} fill className="object-cover" />
          </div>
        ) : null}
      </div>
      {mainCategories ? (
        <div className="space-y-2">
          <Label htmlFor={`${id}-parent`}>{t('fields.parent')}</Label>
          <Select name="parentId">
            <SelectTrigger id={`${id}-parent`}>
              <SelectValue placeholder={t('fields.parentPlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="null">{t('fields.parentNone')}</SelectItem>
              {mainCategories.map((cat) => (
                <SelectItem key={cat.id} value={cat.id}>
                  {cat.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      <div className="flex justify-end">
        <Button type="submit" loading={isSaving} disabled={isUploading}>
          {category ? t('update') : t('create')}
        </Button>
      </div>
    </form>
  );
}

export function CategoryList({ initialCategories }: { initialCategories: Category[] }) {
  const t = useTranslations('app.admin.categories');
  const [categories, setCategories] = useState<Category[]>(initialCategories);
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);

  const mainCategories = categories.filter((cat) => !cat.parentId);
  const getSubcategories = (parentId: string) =>
    categories.filter((cat) => cat.parentId === parentId);

  const handleAddCategory = async (formData: FormData) => {
    try {
      // Only send the image when one was uploaded.
      if (!formData.get('image')) formData.delete('image');

      const response = await fetch('/api/admin/categories', { method: 'POST', body: formData });
      if (!response.ok) throw new Error(await errorMessage(response));

      const newCategory: Category = await response.json();
      setCategories((current) => [...current, newCategory]);
      setIsAddDialogOpen(false);
      toast.success(t('added'));
      return true;
    } catch (error) {
      console.error('Error adding category:', error);
      toast.error(t('addError'), {
        description: error instanceof Error && error.message ? error.message : undefined,
      });
      return false;
    }
  };

  const handleEditCategory = async (id: string, formData: FormData) => {
    try {
      const oldCategory = categories.find((cat) => cat.id === id);
      const imageUrl = formData.get('image') as string;
      // No image: the route clears it.
      if (!imageUrl) formData.delete('image');

      const response = await fetch(`/api/admin/categories/${id}`, {
        method: 'PATCH',
        // No Content-Type: the browser sets it with the FormData boundary.
        headers: { Accept: 'application/json' },
        body: formData,
      });
      if (!response.ok) throw new Error(await errorMessage(response));

      const updatedCategory: Category = await response.json();
      setCategories((current) => current.map((cat) => (cat.id === id ? updatedCategory : cat)));

      // The old image is replaced or removed: delete it from storage.
      if (isBlobImage(oldCategory?.image) && oldCategory.image !== imageUrl) {
        await deleteCategoryImage(oldCategory.image, t);
      }

      toast.success(t('updated'));
      return true;
    } catch (error) {
      console.error('Error updating category:', error);
      toast.error(t('updateError'), {
        description: error instanceof Error && error.message ? error.message : undefined,
      });
      return false;
    }
  };

  const handleDeleteCategory = async (id: string) => {
    try {
      const category = categories.find((cat) => cat.id === id);

      const response = await fetch(`/api/admin/categories/${id}`, {
        method: 'DELETE',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) throw new Error(await errorMessage(response));

      setCategories((current) => current.filter((cat) => cat.id !== id));

      if (isBlobImage(category?.image)) {
        await deleteCategoryImage(category.image, t);
      }

      toast.success(t('deleted'));
    } catch (error) {
      console.error('Error deleting category:', error);
      toast.error(t('deleteError'), {
        description: error instanceof Error && error.message ? error.message : undefined,
      });
    }
  };

  const addButton = (
    <Dialog open={isAddDialogOpen} onOpenChange={setIsAddDialogOpen}>
      <DialogTrigger asChild>
        <Button>
          <Plus aria-hidden />
          {t('add')}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('addTitle')}</DialogTitle>
        </DialogHeader>
        {/* Remounted on each open so the form starts empty. */}
        {isAddDialogOpen ? (
          <CategoryForm mainCategories={mainCategories} onSubmit={handleAddCategory} />
        ) : null}
      </DialogContent>
    </Dialog>
  );

  if (mainCategories.length === 0) {
    return (
      <EmptyState
        icon={FolderTree}
        title={t('empty.title')}
        description={t('empty.description')}
        action={addButton}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-end">{addButton}</div>
      <Panel variant="list">
        {mainCategories.map((category) => (
          <CategoryRow
            key={category.id}
            category={category}
            subcategories={getSubcategories(category.id)}
            onEdit={handleEditCategory}
            onDelete={handleDeleteCategory}
          />
        ))}
      </Panel>
    </div>
  );
}

function CategoryRow({
  category,
  subcategories,
  onEdit,
  onDelete,
  nested = false,
}: {
  category: Category;
  subcategories: Category[];
  onEdit: (id: string, formData: FormData) => Promise<boolean>;
  onDelete: (id: string) => Promise<void>;
  nested?: boolean;
}) {
  const t = useTranslations('app.admin.categories');
  const [isExpanded, setIsExpanded] = useState(true);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [isDeleting, startDeleting] = useTransition();

  const handleEdit = async (formData: FormData) => {
    const saved = await onEdit(category.id, formData);
    if (saved) setIsEditDialogOpen(false);
    return saved;
  };

  return (
    <div>
      <div className={cn('flex items-center gap-3 px-4 py-3', nested && 'py-2')}>
        {subcategories.length > 0 ? (
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={() => setIsExpanded(!isExpanded)}
            aria-expanded={isExpanded}
            aria-label={t('toggleLabel', { name: category.name })}
          >
            {isExpanded ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
          </Button>
        ) : (
          !nested && <span className="size-7 shrink-0" aria-hidden />
        )}
        {category.image ? (
          <div className="relative size-8 shrink-0 overflow-hidden rounded-full">
            <Image src={category.image} alt="" fill className="object-cover" />
          </div>
        ) : null}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-eleva-neutral-900">{category.name}</p>
          {category.description ? (
            <p className="truncate text-xs text-eleva-neutral-900/60">{category.description}</p>
          ) : null}
        </div>
        <div className="flex shrink-0 gap-1">
          <Dialog open={isEditDialogOpen} onOpenChange={setIsEditDialogOpen}>
            <DialogTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label={t('editLabel', { name: category.name })}
              >
                <Pencil aria-hidden />
              </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>{t('editTitle')}</DialogTitle>
              </DialogHeader>
              {isEditDialogOpen ? <CategoryForm category={category} onSubmit={handleEdit} /> : null}
            </DialogContent>
          </Dialog>
          <Button
            variant="ghost"
            size="icon"
            className="size-8 text-eleva-danger hover:text-eleva-danger"
            onClick={() => startDeleting(() => onDelete(category.id))}
            loading={isDeleting}
            aria-label={t('deleteLabel', { name: category.name })}
          >
            {!isDeleting ? <Trash2 aria-hidden /> : null}
          </Button>
        </div>
      </div>
      {subcategories.length > 0 && isExpanded ? (
        <div className="mb-2 ml-14 mr-4 border-l border-eleva-neutral-200 pl-2">
          {subcategories.map((subcategory) => (
            <CategoryRow
              key={subcategory.id}
              category={subcategory}
              subcategories={[]}
              onEdit={onEdit}
              onDelete={onDelete}
              nested
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
