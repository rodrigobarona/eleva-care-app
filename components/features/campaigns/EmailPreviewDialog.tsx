'use client';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Loader2 } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * A rendered email in a dialog. The HTML runs in a sandboxed iframe (no
 * scripts, no access to the page).
 */
export function EmailPreviewDialog({
  open,
  onOpenChange,
  title,
  description,
  html,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  /** Null while it's loading. */
  html: string | null;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92vh] flex-col gap-3 sm:max-w-[680px]">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? (
            <DialogDescription className="break-words">{description}</DialogDescription>
          ) : null}
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-hidden rounded-md border border-eleva-neutral-200">
          {html === null ? (
            <div className="flex h-[70vh] items-center justify-center">
              <Loader2 className="size-5 animate-spin text-eleva-neutral-900/50" aria-hidden />
            </div>
          ) : (
            <iframe title={title} srcDoc={html} sandbox="" className="h-[70vh] w-full bg-white" />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
