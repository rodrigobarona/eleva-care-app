'use client';

import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { getIntlLocale } from '@/lib/i18n/utils';
import { cn } from '@/lib/utils';
import { generatePrivateBookingLink } from '@/server/actions/events';
import { CalendarDays, Clock, Copy, CopyCheck, LockOpen } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import React from 'react';
import { toast } from 'sonner';

type BookableEvent = { id: string; name: string; isActive?: boolean };

type PrivateBookingLinkDialogProps = {
  username: string;
  /** Prefills "Lock to email" (e.g. from a client's page). */
  defaultGuestEmail?: string;
  /** Replaces the default icon button that opens the dialog. */
  trigger?: React.ReactNode;
} & (
  | { eventId: string; eventName: string; events?: never }
  /** Lets the expert choose the event inside the dialog. */
  | { events: BookableEvent[]; eventId?: never; eventName?: never }
);

/**
 * Lets an expert generate a private booking link for a specific date/time of
 * one of their events. The chosen slot can be outside their normal
 * availability; the customer who opens the link can book exactly that slot.
 */
export function PrivateBookingLinkDialog({
  username,
  defaultGuestEmail = '',
  trigger,
  ...eventProps
}: PrivateBookingLinkDialogProps) {
  const t = useTranslations('app.events.privateLink');
  const locale = useLocale();
  const events = eventProps.events;
  const [selectedEventId, setSelectedEventId] = React.useState(
    events ? (events[0]?.id ?? '') : eventProps.eventId,
  );
  const eventId = events ? selectedEventId : eventProps.eventId;
  const eventName = events
    ? (events.find((event) => event.id === selectedEventId)?.name ?? '')
    : eventProps.eventName;
  const [open, setOpen] = React.useState(false);
  const [date, setDate] = React.useState<Date | undefined>(undefined);
  const [time, setTime] = React.useState('10:00');
  const [expiryDays, setExpiryDays] = React.useState('7');
  const [guestEmail, setGuestEmail] = React.useState(defaultGuestEmail);
  const [isGenerating, setIsGenerating] = React.useState(false);
  const [generatedUrl, setGeneratedUrl] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [calendarOpen, setCalendarOpen] = React.useState(false);

  const timeZone = React.useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);
  const dateFormat = React.useMemo(
    () => new Intl.DateTimeFormat(getIntlLocale(locale), { dateStyle: 'long' }),
    [locale],
  );

  const resetState = React.useCallback(() => {
    setDate(undefined);
    setTime('10:00');
    setExpiryDays('7');
    setGuestEmail(defaultGuestEmail);
    setGeneratedUrl(null);
    setCopied(false);
    setIsGenerating(false);
  }, [defaultGuestEmail]);

  const handleOpenChange = React.useCallback(
    (next: boolean) => {
      setOpen(next);
      if (!next) resetState();
    },
    [resetState],
  );

  const handleGenerate = React.useCallback(async () => {
    if (!date) {
      toast.error(t('errors.chooseDate'));
      return;
    }
    if (!time) {
      toast.error(t('errors.chooseTime'));
      return;
    }

    // The time is entered in the expert's local zone; combine the selected
    // calendar day with the time-of-day so the ISO start reflects that slot.
    const [hours, minutes] = time.split(':').map(Number);
    const start = new Date(date);
    start.setHours(hours ?? 0, minutes ?? 0, 0, 0);
    if (Number.isNaN(start.getTime())) {
      toast.error(t('errors.invalidDateTime'));
      return;
    }

    setIsGenerating(true);
    try {
      const result = await generatePrivateBookingLink({
        eventId,
        username,
        startTime: start.toISOString(),
        expiryDays: Number(expiryDays) || 7,
        guestEmail: guestEmail.trim() || undefined,
      });

      if (result.error || !result.url) {
        toast.error(result.code ? t(`errors.${result.code}`) : t('errors.failed'));
        return;
      }

      setGeneratedUrl(result.url);
    } catch (error) {
      console.error('Failed to generate private booking link:', error);
      toast.error(t('errors.failed'));
    } finally {
      setIsGenerating(false);
    }
  }, [date, time, eventId, expiryDays, guestEmail, username, t]);

  const handleCopy = React.useCallback(() => {
    if (!generatedUrl) return;
    navigator.clipboard
      .writeText(generatedUrl)
      .then(() => {
        setCopied(true);
        toast.success(t('copied'));
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => toast.error(t('copyFailed')));
  }, [generatedUrl, t]);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {trigger ? (
        <DialogTrigger asChild>{trigger}</DialogTrigger>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>
            <DialogTrigger asChild>
              <Button
                size="icon"
                variant="ghost"
                className="rounded-none border-r border-eleva-neutral-200"
                aria-label={t('trigger')}
              >
                <LockOpen aria-hidden />
              </Button>
            </DialogTrigger>
          </TooltipTrigger>
          <TooltipContent>
            <p>{t('trigger')}</p>
          </TooltipContent>
        </Tooltip>
      )}

      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('description', { name: eventName })}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {events && events.length > 1 && (
            <div className="space-y-2">
              <Label htmlFor="private-link-event">{t('event')}</Label>
              <Select
                value={selectedEventId}
                onValueChange={(value) => {
                  setSelectedEventId(value);
                  setGeneratedUrl(null);
                }}
              >
                <SelectTrigger id="private-link-event">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {events.map((event) => (
                    <SelectItem key={event.id} value={event.id}>
                      {event.name}
                      {event.isActive === false ? ` ${t('notPublic')}` : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>{t('date')}</Label>
                <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      className={cn(
                        'w-full justify-start text-left font-normal',
                        !date && 'text-eleva-neutral-900/60',
                      )}
                    >
                      <CalendarDays aria-hidden />
                      {date ? dateFormat.format(date) : t('pickDate')}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                      mode="single"
                      selected={date}
                      onSelect={(next) => {
                        setDate(next);
                        setGeneratedUrl(null);
                        setCalendarOpen(false);
                      }}
                      disabled={{ before: new Date(new Date().setHours(0, 0, 0, 0)) }}
                      autoFocus
                    />
                  </PopoverContent>
                </Popover>
              </div>
              <div className="space-y-2">
                <Label htmlFor="private-link-time">{t('startTime')}</Label>
                <InputGroup>
                  <InputGroupAddon>
                    <Clock className="size-4" aria-hidden />
                  </InputGroupAddon>
                  <InputGroupInput
                    id="private-link-time"
                    type="time"
                    value={time}
                    onChange={(e) => {
                      setTime(e.target.value);
                      setGeneratedUrl(null);
                    }}
                    onClick={(e) => {
                      if (typeof e.currentTarget.showPicker === 'function') {
                        e.currentTarget.showPicker();
                      }
                    }}
                    className="[&::-webkit-calendar-picker-indicator]:hidden"
                  />
                </InputGroup>
              </div>
            </div>
            <p className="text-xs text-eleva-neutral-900/60">{t('timeZone', { timeZone })}</p>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="private-link-expiry">{t('expiry')}</Label>
              <Input
                id="private-link-expiry"
                type="number"
                min={1}
                max={90}
                value={expiryDays}
                onChange={(e) => {
                  setExpiryDays(e.target.value);
                  setGeneratedUrl(null);
                }}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="private-link-email">{t('email')}</Label>
              <Input
                id="private-link-email"
                type="email"
                placeholder={t('emailPlaceholder')}
                value={guestEmail}
                onChange={(e) => {
                  setGuestEmail(e.target.value);
                  setGeneratedUrl(null);
                }}
              />
            </div>
          </div>

          {generatedUrl && (
            <div className="space-y-2">
              <Label htmlFor="private-link-url">{t('url')}</Label>
              <InputGroup>
                <InputGroupInput
                  id="private-link-url"
                  readOnly
                  value={generatedUrl}
                  className="font-mono text-xs"
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupButton size="icon-xs" aria-label={t('copy')} onClick={handleCopy}>
                    {copied ? <CopyCheck className="size-4" /> : <Copy className="size-4" />}
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button
            type="button"
            onClick={handleGenerate}
            loading={isGenerating}
            disabled={!eventId || !date || !time}
          >
            {isGenerating ? t('generating') : generatedUrl ? t('regenerate') : t('generate')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
