import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import { KEYBOARD_STATE_EVENT } from '@/frontend/shared/keyboard';
import { KeyboardSection } from '../keyboard-section';

/** The bridge Android injects into the WebView, with its answers under the test's control. */
function installBridge({ enabled = false, isDefault = false, available = true } = {}) {
  const bridge = {
    available: vi.fn(() => available),
    enabled: vi.fn(() => enabled),
    isDefault: vi.fn(() => isDefault),
    openSettings: vi.fn(),
    openPicker: vi.fn(),
  };
  vi.stubGlobal('RoyShellKeyboard', bridge);
  return bridge;
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('KeyboardSection', () => {
  it('draws nothing without the native bridge', () => {
    render(<KeyboardSection />);
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('draws nothing when the shell cannot run the IME', () => {
    installBridge({ available: false });
    render(<KeyboardSection />);
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('opens keyboard settings while the IME is not enabled', () => {
    const bridge = installBridge({ enabled: false });
    render(<KeyboardSection />);

    const toggle = screen.getByRole('switch');
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(toggle);

    expect(bridge.openSettings).toHaveBeenCalledTimes(1);
    expect(bridge.openPicker).not.toHaveBeenCalled();
  });

  it('opens the picker once the IME is enabled but not chosen', () => {
    const bridge = installBridge({ enabled: true, isDefault: false });
    render(<KeyboardSection />);

    fireEvent.click(screen.getByRole('switch'));

    expect(bridge.openPicker).toHaveBeenCalledTimes(1);
    expect(bridge.openSettings).not.toHaveBeenCalled();
  });

  it('shows the checked switch when Android reports our IME as chosen', () => {
    const bridge = installBridge({ enabled: true, isDefault: true });
    render(<KeyboardSection />);

    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('switch'));
    expect(bridge.openPicker).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['focus', () => fireEvent.focus(window)],
    ['pageshow', () => fireEvent(window, new Event('pageshow'))],
    ['visibilitychange', () => fireEvent(document, new Event('visibilitychange'))],
    [
      'the shell resume event',
      () => act(() => window.dispatchEvent(new Event(KEYBOARD_STATE_EVENT))),
    ],
  ])('reads the answer again on %s', (_name, announce) => {
    const bridge = installBridge({ enabled: false, isDefault: false });
    render(<KeyboardSection />);
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false');

    bridge.isDefault.mockReturnValue(true);
    announce();

    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
  });
});
