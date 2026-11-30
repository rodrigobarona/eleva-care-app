'use client';

import { HighlightMarkdown } from '@/components/shared/rich-text/extensions/highlight-markdown';
import '@/components/shared/rich-text/types';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { TaskItem } from '@tiptap/extension-task-item';
import { TaskList } from '@tiptap/extension-task-list';
import { Placeholder } from '@tiptap/extensions';
import { type Editor, EditorContent, type Extensions, useEditorState } from '@tiptap/react';
import { StarterKit } from '@tiptap/starter-kit';
import {
  Bold,
  CheckSquare,
  Heading2,
  Heading3,
  Highlighter,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  Redo2,
  Table as TableIcon,
  Underline,
  Undo2,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Markdown } from 'tiptap-markdown';

/**
 * Editor setup for session notes. StarterKit already brings bold, italic,
 * underline, headings, lists, links and undo; registering those again (as
 * the old editor did) makes Tiptap warn about duplicates and misbehave.
 */
export function createSessionNoteExtensions(): Extensions {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      link: {
        openOnClick: false,
        autolink: true,
        defaultProtocol: 'https',
        HTMLAttributes: { class: 'text-primary underline', rel: 'noopener noreferrer' },
      },
    }),
    // Reads notes saved as Markdown by the old editor, and Markdown pasted in.
    Markdown.configure({
      html: false,
      transformPastedText: true,
      transformCopiedText: false,
      tightLists: true,
      bulletListMarker: '-',
    }),
    HighlightMarkdown.configure({
      HTMLAttributes: { class: 'rounded bg-yellow-200 px-0.5' },
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader,
    TableCell,
    Placeholder.configure({
      placeholder: 'Write your notes about this session…',
    }),
  ];
}

export const SESSION_NOTE_EDITOR_CLASS =
  'session-note prose prose-sm max-w-none min-h-full px-4 py-3 focus:outline-none sm:px-6';

function ToolbarButton({
  label,
  active = false,
  disabled = false,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn('h-8 w-8 shrink-0 p-0', active && 'bg-accent text-accent-foreground')}
    >
      {children}
    </Button>
  );
}

function Divider() {
  return <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-border" />;
}

function NoteToolbar({ editor }: { editor: Editor }) {
  // Tiptap 3 doesn't re-render on every change: subscribe to what the buttons show.
  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current.isActive('bold'),
      italic: current.isActive('italic'),
      underline: current.isActive('underline'),
      highlight: current.isActive('highlight'),
      h2: current.isActive('heading', { level: 2 }),
      h3: current.isActive('heading', { level: 3 }),
      bulletList: current.isActive('bulletList'),
      orderedList: current.isActive('orderedList'),
      taskList: current.isActive('taskList'),
      link: current.isActive('link'),
      table: current.isActive('table'),
      canUndo: current.can().undo(),
      canRedo: current.can().redo(),
    }),
  });

  const toggleLink = () => {
    if (state.link) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
      return;
    }
    const url = window.prompt('Link address (URL)');
    if (url?.trim()) {
      editor.chain().focus().extendMarkRange('link').setLink({ href: url.trim() }).run();
    }
  };

  return (
    <div
      role="toolbar"
      aria-label="Formatting"
      className="flex items-center gap-0.5 overflow-x-auto border-b bg-muted/30 px-2 py-1.5"
    >
      <ToolbarButton
        label="Bold (Cmd+B)"
        active={state.bold}
        onClick={() => editor.chain().focus().toggleBold().run()}
      >
        <Bold className="h-4 w-4" />
      </ToolbarButton>
      <ToolbarButton
        label="Italic (Cmd+I)"
        active={state.italic}
        onClick={() => editor.chain().focus().toggleItalic().run()}
      >
        <Italic className="h-4 w-4" />
      </ToolbarButton>
      <ToolbarButton
        label="Underline (Cmd+U)"
        active={state.underline}
        onClick={() => editor.chain().focus().toggleUnderline().run()}
      >
        <Underline className="h-4 w-4" />
      </ToolbarButton>
      <ToolbarButton
        label="Highlight"
        active={state.highlight}
        onClick={() => editor.chain().focus().toggleHighlight().run()}
      >
        <Highlighter className="h-4 w-4" />
      </ToolbarButton>
      <Divider />
      <ToolbarButton
        label="Heading"
        active={state.h2}
        onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
      >
        <Heading2 className="h-4 w-4" />
      </ToolbarButton>
      <ToolbarButton
        label="Subheading"
        active={state.h3}
        onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
      >
        <Heading3 className="h-4 w-4" />
      </ToolbarButton>
      <Divider />
      <ToolbarButton
        label="Bulleted list"
        active={state.bulletList}
        onClick={() => editor.chain().focus().toggleBulletList().run()}
      >
        <List className="h-4 w-4" />
      </ToolbarButton>
      <ToolbarButton
        label="Numbered list"
        active={state.orderedList}
        onClick={() => editor.chain().focus().toggleOrderedList().run()}
      >
        <ListOrdered className="h-4 w-4" />
      </ToolbarButton>
      <ToolbarButton
        label="Checklist"
        active={state.taskList}
        onClick={() => editor.chain().focus().toggleTaskList().run()}
      >
        <CheckSquare className="h-4 w-4" />
      </ToolbarButton>
      <Divider />
      <ToolbarButton
        label={state.link ? 'Remove link' : 'Add link'}
        active={state.link}
        onClick={toggleLink}
      >
        <LinkIcon className="h-4 w-4" />
      </ToolbarButton>
      <ToolbarButton
        label="Insert table"
        disabled={state.table}
        onClick={() =>
          editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
        }
      >
        <TableIcon className="h-4 w-4" />
      </ToolbarButton>
      <Divider />
      <ToolbarButton
        label="Undo (Cmd+Z)"
        disabled={!state.canUndo}
        onClick={() => editor.chain().focus().undo().run()}
      >
        <Undo2 className="h-4 w-4" />
      </ToolbarButton>
      <ToolbarButton
        label="Redo (Cmd+Shift+Z)"
        disabled={!state.canRedo}
        onClick={() => editor.chain().focus().redo().run()}
      >
        <Redo2 className="h-4 w-4" />
      </ToolbarButton>
    </div>
  );
}

/** Toolbar and writing area for an editor created with `createSessionNoteExtensions`. */
export function SessionNoteEditor({ editor }: { editor: Editor }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <NoteToolbar editor={editor} />
      <div
        className="min-h-0 flex-1 cursor-text overflow-y-auto"
        onClick={(event) => {
          // Clicking the empty space under the text puts the cursor at the end.
          if (event.target === event.currentTarget) editor.commands.focus('end');
        }}
      >
        <EditorContent editor={editor} className="h-full" />
      </div>
    </div>
  );
}
