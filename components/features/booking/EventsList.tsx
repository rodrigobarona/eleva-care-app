'use client';

import { CopyEventButton } from '@/components/features/booking/CopyEventButton';
import { PrivateBookingLinkDialog } from '@/components/features/booking/PrivateBookingLinkDialog';
import { ShareKitDialog } from '@/components/features/share/ShareKitDialog';
import { EmptyState, Panel, PanelRow, StatusBadge } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { getIntlLocale } from '@/lib/i18n/utils';
import { cn } from '@/lib/utils';
import { updateEventActiveState, updateEventOrder } from '@/server/actions/events';
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  CalendarPlus,
  CalendarRange,
  Clock,
  ExternalLink,
  GripVertical,
  Pencil,
  Share2,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import React from 'react';
import { toast } from 'sonner';

type Event = {
  id: string;
  slug: string;
  isActive: boolean;
  name: string;
  description: string | null;
  durationInMinutes: number;
  price: number;
  currency?: string;
};

interface EventsListProps {
  initialEvents: Event[];
  username: string;
}

/**
 * The expert's events as a sortable list. Turning an event on/off and
 * reordering update the list at once, then save; while a save is running the
 * affected controls are disabled, and a failed save puts the list back.
 */
export function EventsList({ initialEvents, username }: EventsListProps) {
  const t = useTranslations('app.events');
  const locale = useLocale();
  const [events, setEvents] = React.useState(initialEvents);
  const [pendingIds, setPendingIds] = React.useState<ReadonlySet<string>>(new Set());
  const [isReordering, setIsReordering] = React.useState(false);
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const formats = React.useMemo(() => {
    const intlLocale = getIntlLocale(locale);
    return {
      duration: new Intl.NumberFormat(intlLocale, {
        style: 'unit',
        unit: 'minute',
        unitDisplay: 'short',
      }),
      price: (cents: number, currency = 'eur') =>
        new Intl.NumberFormat(intlLocale, {
          style: 'currency',
          currency: currency.toUpperCase(),
          minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
        }).format(cents / 100),
    };
  }, [locale]);

  const handleDragEnd = async ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id || isReordering) return;

    const previous = events;
    const oldIndex = previous.findIndex((item) => item.id === active.id);
    const newIndex = previous.findIndex((item) => item.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;

    const reordered = arrayMove(previous, oldIndex, newIndex);
    setEvents(reordered);
    setIsReordering(true);

    try {
      const result = await updateEventOrder(
        reordered.map((item, index) => ({ id: item.id, order: index })),
      );
      if ('error' in result) throw new Error(result.error);
      toast.success(t('list.orderSaved'));
    } catch (error) {
      console.error('Failed to update event order:', error);
      setEvents(previous);
      toast.error(t('list.orderFailed'));
    } finally {
      setIsReordering(false);
    }
  };

  const setPending = (eventId: string, pending: boolean) =>
    setPendingIds((current) => {
      const next = new Set(current);
      if (pending) next.add(eventId);
      else next.delete(eventId);
      return next;
    });

  const setActive = (eventId: string, isActive: boolean) =>
    setEvents((current) =>
      current.map((item) => (item.id === eventId ? { ...item, isActive } : item)),
    );

  const handleToggleActive = async (eventId: string, currentState: boolean) => {
    if (pendingIds.has(eventId)) return;

    setActive(eventId, !currentState);
    setPending(eventId, true);

    try {
      const result = await updateEventActiveState(eventId, !currentState);
      if (!result || result.error) throw new Error('Failed to update event');
      toast.success(currentState ? t('list.turnedOff') : t('list.turnedOn'));
    } catch (error) {
      console.error('Failed to update event:', error);
      setActive(eventId, currentState);
      toast.error(t('list.toggleFailed'));
    } finally {
      setPending(eventId, false);
    }
  };

  if (events.length === 0) {
    return (
      <EmptyState
        icon={CalendarRange}
        title={t('empty.title')}
        description={t('empty.description')}
        action={
          <Button asChild>
            <Link href="/booking/events/new">
              <CalendarPlus aria-hidden />
              {t('newEvent')}
            </Link>
          </Button>
        }
      />
    );
  }

  return (
    <TooltipProvider>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={events} strategy={verticalListSortingStrategy}>
          <Panel variant="list" aria-busy={isReordering || undefined}>
            {events.map((event) => (
              <SortableEventRow
                key={event.id}
                event={event}
                username={username}
                pending={pendingIds.has(event.id)}
                reordering={isReordering}
                durationLabel={formats.duration.format(event.durationInMinutes)}
                priceLabel={
                  event.price === 0 ? t('list.free') : formats.price(event.price, event.currency)
                }
                onToggleActive={handleToggleActive}
              />
            ))}
          </Panel>
        </SortableContext>
      </DndContext>
    </TooltipProvider>
  );
}

function SortableEventRow({
  event,
  username,
  pending,
  reordering,
  durationLabel,
  priceLabel,
  onToggleActive,
}: {
  event: Event;
  username: string;
  pending: boolean;
  reordering: boolean;
  durationLabel: string;
  priceLabel: string;
  onToggleActive: (eventId: string, currentState: boolean) => Promise<void>;
}) {
  const t = useTranslations('app.events');
  const tShare = useTranslations('app.share');
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: event.id,
    disabled: reordering,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };
  const editHref = `/booking/events/${event.slug}/edit`;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn('relative bg-white', isDragging && 'z-10 shadow-lg')}
    >
      <PanelRow
        className={cn('flex-wrap sm:flex-nowrap', !event.isActive && 'bg-eleva-neutral-900/[0.02]')}
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              {...attributes}
              {...listeners}
              aria-label={t('list.reorderLabel', { name: event.name })}
              disabled={reordering}
              className="-m-2 shrink-0 cursor-grab touch-none rounded-md p-2 text-eleva-neutral-900/40 hover:bg-eleva-neutral-900/5 hover:text-eleva-neutral-900 active:cursor-grabbing disabled:cursor-wait disabled:opacity-50"
            >
              <GripVertical className="size-4" aria-hidden />
            </button>
          </TooltipTrigger>
          <TooltipContent>{t('list.dragToReorder')}</TooltipContent>
        </Tooltip>

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <Link
              href={editHref}
              className={cn(
                'truncate text-sm font-medium text-eleva-neutral-900 hover:text-eleva-primary hover:underline',
                !event.isActive && 'text-eleva-neutral-900/60',
              )}
            >
              {event.name}
            </Link>
            {!event.isActive ? (
              <StatusBadge tone="neutral">{t('list.inactive')}</StatusBadge>
            ) : null}
          </div>
          <p className="mt-0.5 truncate text-xs text-eleva-neutral-900/60">
            /{username}/{event.slug}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <StatusBadge tone="neutral">
              <Clock className="size-3" aria-hidden />
              {durationLabel}
            </StatusBadge>
            <StatusBadge tone="neutral">{priceLabel}</StatusBadge>
          </div>
        </div>

        <div className="flex w-full items-center justify-end gap-4 sm:w-auto">
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex">
                <Switch
                  checked={event.isActive}
                  disabled={pending}
                  aria-busy={pending || undefined}
                  aria-label={t('list.toggleLabel', { name: event.name })}
                  onCheckedChange={() => onToggleActive(event.id, event.isActive)}
                />
              </span>
            </TooltipTrigger>
            <TooltipContent>{event.isActive ? t('list.turnOff') : t('list.turnOn')}</TooltipContent>
          </Tooltip>

          <div className="inline-flex items-center rounded-md border border-eleva-neutral-200">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  asChild
                  size="icon"
                  variant="ghost"
                  className="rounded-r-none border-r border-eleva-neutral-200"
                >
                  <a
                    href={`/${username}/${event.slug}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={t('list.openPage')}
                  >
                    <ExternalLink aria-hidden />
                  </a>
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('list.openPage')}</TooltipContent>
            </Tooltip>

            <CopyEventButton
              variant="ghost"
              size="icon"
              eventSlug={event.slug}
              username={username}
              wrapped
              className="rounded-none border-r border-eleva-neutral-200"
            />

            {event.isActive && (
              <Tooltip>
                <ShareKitDialog
                  username={username}
                  target={{ kind: 'service', eventSlug: event.slug, eventName: event.name }}
                  trigger={
                    <TooltipTrigger asChild>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="rounded-none border-r border-eleva-neutral-200"
                        aria-label={tShare('button')}
                      >
                        <Share2 aria-hidden />
                      </Button>
                    </TooltipTrigger>
                  }
                />
                <TooltipContent>{tShare('button')}</TooltipContent>
              </Tooltip>
            )}

            <PrivateBookingLinkDialog
              eventId={event.id}
              eventName={event.name}
              username={username}
            />

            <Tooltip>
              <TooltipTrigger asChild>
                <Button asChild size="icon" variant="ghost" className="rounded-l-none">
                  <Link href={editHref} aria-label={t('list.edit')}>
                    <Pencil aria-hidden />
                  </Link>
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('list.edit')}</TooltipContent>
            </Tooltip>
          </div>
        </div>
      </PanelRow>
    </div>
  );
}
