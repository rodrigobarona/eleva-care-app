import { ScheduleForm } from '@/components/features/forms/ScheduleForm';
import { SchedulingSettingsForm } from '@/components/features/forms/SchedulingSettingsForm';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

// Radix Switch measures itself; jsdom has no ResizeObserver.
global.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const mockGetBlockedDates = jest.fn<(...args: unknown[]) => Promise<unknown>>();

jest.mock('@/server/actions/blocked-dates', () => ({
  addBlockedDates: jest.fn(),
  getBlockedDates: mockGetBlockedDates,
  removeBlockedDate: jest.fn(),
  updateBlockedDate: jest.fn(),
}));

jest.mock('@/server/actions/schedule', () => ({
  saveSchedule: jest.fn(),
}));

jest.mock('sonner', () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}));

describe('ScheduleForm', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const schedule = {
    timezone: 'Europe/Lisbon',
    availabilities: [
      { dayOfWeek: 'monday' as const, startTime: '09:00', endTime: '12:00' },
      { dayOfWeek: 'monday' as const, startTime: '14:00', endTime: '17:00' },
      { dayOfWeek: 'tuesday' as const, startTime: '09:00', endTime: '17:00' },
    ],
  };

  it('uses the blocked dates from the page instead of fetching them again', () => {
    render(
      <ScheduleForm
        schedule={schedule}
        blockedDates={[
          { id: 1, date: new Date('2026-12-24T00:00:00Z'), reason: 'Holiday', timezone: 'UTC' },
        ]}
      />,
    );

    expect(mockGetBlockedDates).not.toHaveBeenCalled();
    expect(screen.getByText('Holiday')).toBeTruthy();
    expect(screen.queryByText('No blocked dates yet.')).toBeNull();
  });

  it('shows localized day names and an inline empty state', () => {
    render(<ScheduleForm schedule={schedule} blockedDates={[]} />);

    expect(screen.getByText('Monday')).toBeTruthy();
    expect(screen.getByText('Sunday')).toBeTruthy();
    expect(screen.getByText('No blocked dates yet.')).toBeTruthy();
    expect(screen.getAllByText('Unavailable')).toHaveLength(5);
  });

  it('turning a day off removes only that day’s slots and shows the save button', () => {
    render(<ScheduleForm schedule={schedule} blockedDates={[]} />);

    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();

    fireEvent.click(screen.getByRole('switch', { name: 'Monday' }));

    expect(screen.getAllByText('Unavailable')).toHaveLength(6);
    expect(screen.getByRole('switch', { name: 'Tuesday' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeTruthy();
  });
});

describe('SchedulingSettingsForm', () => {
  it('renders the settings it is given without fetching on mount', () => {
    const fetchSpy = jest.fn();
    global.fetch = fetchSpy as unknown as typeof fetch;

    render(
      <SchedulingSettingsForm
        settings={{
          beforeEventBuffer: 0,
          afterEventBuffer: 15,
          minimumNotice: 2880,
          timeSlotInterval: 30,
          bookingWindowDays: 60,
          bookingRequests: 'off',
        }}
      />,
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.getByText('Buffer times')).toBeTruthy();
    expect(screen.getByText('Booking window')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });
});
