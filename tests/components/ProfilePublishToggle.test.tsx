import { ProfilePublishToggle } from '@/components/features/profile/ProfilePublishToggle';
import { beforeEach, describe, expect, it } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

// Create a properly configured jest mock function before mocking the module
const mockToggleProfilePublication = jest.fn<Promise<any>, any[]>();
const mockCheckExpertSetupStatus = jest.fn<Promise<any>, any[]>();

// Mock the server actions. Uses the global `jest` (SWC only hoists
// jest.mock for it, not for the @jest/globals import), and the factories run
// before the consts above are initialised, so they call the mocks lazily.
jest.mock('@/server/actions/expert-profile', () => ({
  toggleProfilePublication: (...args: unknown[]) => mockToggleProfilePublication(...args),
}));

jest.mock('@/server/actions/expert-setup', () => ({
  checkExpertSetupStatus: (...args: unknown[]) => mockCheckExpertSetupStatus(...args),
}));

// Mock toast notification
jest.mock('sonner', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
  },
}));

describe('ProfilePublishToggle', () => {
  const mockProps = {
    initialPublishedStatus: false,
  };

  beforeEach(() => {
    jest.clearAllMocks();

    // Set up default mock implementations
    (mockToggleProfilePublication as any).mockResolvedValue({
      success: true,
      isPublished: true,
      message: 'Profile published successfully',
    });

    (mockCheckExpertSetupStatus as any).mockResolvedValue({
      success: true,
      setupStatus: {
        profile: true,
        events: true,
        availability: true,
        identity: true,
        payment: true,
        google_account: true,
      },
      incompleteSteps: [],
    });
  });

  it('should render with correct initial state when not published', () => {
    render(<ProfilePublishToggle {...mockProps} />);

    // Check if the component renders without crashing
    expect(screen.getByText('Not published')).toBeTruthy();

    // Check if the switch is not checked
    const toggle = screen.getByRole('switch');
    expect(toggle.getAttribute('aria-checked')).toBe('false');
  });

  it('should show correct text when published', () => {
    const publishedProps = { initialPublishedStatus: true };

    render(<ProfilePublishToggle {...publishedProps} />);

    expect(screen.getByText('Published')).toBeTruthy();

    // Check if the switch is checked
    const toggle = screen.getByRole('switch');
    expect(toggle.getAttribute('aria-checked')).toBe('true');
  });

  it('should show a dialog when toggle is clicked', async () => {
    render(<ProfilePublishToggle {...mockProps} />);

    const toggle = screen.getByRole('switch');

    await act(async () => {
      fireEvent.click(toggle);
      // Wait for async operations to complete
      await new Promise((resolve) => setTimeout(resolve, 200));
    });

    // All steps are done: the publish dialog, with publishing blocked until
    // the agreement is accepted
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(screen.getByText('Publish your profile')).toBeTruthy();
    const publishButton = screen.getByRole('button', { name: 'Publish profile' });
    expect(publishButton.hasAttribute('disabled')).toBe(true);
  });

  it('publishes after the agreement is accepted', async () => {
    const onPublishedChange = jest.fn();
    render(<ProfilePublishToggle {...mockProps} onPublishedChange={onPublishedChange} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('switch'));
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('checkbox'));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Publish profile' }));
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(mockToggleProfilePublication).toHaveBeenCalledTimes(1);
    expect(onPublishedChange).toHaveBeenCalledWith(true);
    expect(screen.getByText('Published')).toBeTruthy();
  });

  it('shows an error and keeps the switch off when the setup check fails', async () => {
    (mockCheckExpertSetupStatus as any).mockResolvedValue({ success: false, error: 'boom' });
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    render(<ProfilePublishToggle {...mockProps} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('switch'));
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false');
    consoleSpy.mockRestore();
  });

  it('should show incomplete steps dialog when setup is not complete', async () => {
    // Mock incomplete setup
    (mockCheckExpertSetupStatus as any).mockResolvedValue({
      success: true,
      setupStatus: {
        profile: true,
        events: false,
        availability: false,
        identity: true,
        payment: false,
        google_account: true,
      },
      incompleteSteps: ['availability', 'events', 'payment'],
    });

    render(<ProfilePublishToggle {...mockProps} />);

    const toggle = screen.getByRole('switch');

    await act(async () => {
      fireEvent.click(toggle);
      // Wait for async operations
      await new Promise((resolve) => setTimeout(resolve, 200));
    });

    // Should show the incomplete steps dialog
    expect(screen.getByText('Finish setup first')).toBeTruthy();
    expect(screen.getByText('Create at least one service')).toBeTruthy();
  });

  it('should show unpublish dialog when currently published', async () => {
    const publishedProps = { initialPublishedStatus: true };

    render(<ProfilePublishToggle {...publishedProps} />);

    const toggle = screen.getByRole('switch');

    await act(async () => {
      fireEvent.click(toggle);
      // Wait for dialog to appear
      await new Promise((resolve) => setTimeout(resolve, 100));
    });

    // Should show the unpublish confirmation dialog
    expect(screen.getByText('Unpublish your profile')).toBeTruthy();
  });

  it('should verify mock functions are properly set up', () => {
    // This test verifies that our mocks are set up correctly
    expect(typeof mockCheckExpertSetupStatus).toBe('function');
    expect(typeof mockToggleProfilePublication).toBe('function');

    // Test that we can call the mocks directly
    expect(() => mockCheckExpertSetupStatus()).not.toThrow();
    expect(() => mockToggleProfilePublication()).not.toThrow();
  });
});
