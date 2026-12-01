import { PacksList } from '@/components/features/booking/PacksList';
import { deletePack, updatePackActiveState } from '@/server/actions/packs';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { toast } from 'sonner';

// Global `jest` (not @jest/globals): next/jest only hoists `jest.mock` calls on
// the global, and the real server actions must never load here.
jest.mock('@/server/actions/packs', () => ({
  deletePack: jest.fn(),
  updatePackActiveState: jest.fn(),
}));

jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

// Radix Switch measures itself; jsdom has no ResizeObserver.
global.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const mockDeletePack = deletePack as jest.MockedFunction<typeof deletePack>;
const mockUpdatePackActiveState = updatePackActiveState as jest.MockedFunction<
  typeof updatePackActiveState
>;
const mockToast = toast as unknown as { success: jest.Mock; error: jest.Mock };

const pack = {
  id: 'pack-1',
  name: 'Wellness pack',
  description: null,
  sessionsCount: 5,
  price: 25000,
  isActive: true,
  expirationDays: 180,
  event: { name: 'Pelvic health session', slug: 'pelvic-health' },
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe('PacksList', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows the empty state without packs', () => {
    render(<PacksList initialPacks={[]} />);
    expect(screen.getByText('No session packs yet')).toBeTruthy();
    expect(screen.getByRole('link', { name: /New pack/ }).getAttribute('href')).toBe(
      '/booking/packs/new',
    );
  });

  it('renders pack details with plural sessions and validity', () => {
    render(<PacksList initialPacks={[pack]} />);
    expect(screen.getByText('Wellness pack')).toBeTruthy();
    expect(screen.getByText(/5 sessions · .*250\.00 · Valid for 180 days/)).toBeTruthy();
  });

  it('disables the switch while saving and rolls back when the update fails', async () => {
    const pending = deferred<{ error: boolean }>();
    mockUpdatePackActiveState.mockReturnValue(pending.promise);
    render(<PacksList initialPacks={[pack]} />);

    const toggle = screen.getByRole('switch', { name: 'Available for purchase: Wellness pack' });
    fireEvent.click(toggle);

    expect(mockUpdatePackActiveState).toHaveBeenCalledWith('pack-1', false);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect((toggle as HTMLButtonElement).disabled).toBe(true);

    await act(async () => {
      pending.resolve({ error: true });
    });

    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect((toggle as HTMLButtonElement).disabled).toBe(false);
    expect(mockToast.error).toHaveBeenCalledWith("Couldn't update the pack. Try again.");
  });

  it('keeps the delete dialog open while deleting, then removes the row', async () => {
    const pending = deferred<{ error: boolean }>();
    mockDeletePack.mockReturnValue(pending.promise);
    render(<PacksList initialPacks={[pack]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Delete Wellness pack' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete pack' }));

    expect(mockDeletePack).toHaveBeenCalledWith('pack-1');
    const confirm = await screen.findByRole('button', { name: 'Deleting…' });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    await act(async () => {
      pending.resolve({ error: false });
    });

    await waitFor(() => expect(screen.queryByText('Wellness pack')).toBeNull());
    expect(mockToast.success).toHaveBeenCalledWith('Pack deleted');
    expect(screen.getByText('No session packs yet')).toBeTruthy();
  });

  it('shows the server message and keeps the pack when deleting fails', async () => {
    mockDeletePack.mockResolvedValue({ error: true, message: 'This pack wasn’t found.' });
    render(<PacksList initialPacks={[pack]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Delete Wellness pack' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete pack' }));

    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith('This pack wasn’t found.'));
    expect(screen.getAllByText(/Wellness pack/).length).toBeGreaterThan(0);
    expect(mockToast.success).not.toHaveBeenCalled();
  });
});
