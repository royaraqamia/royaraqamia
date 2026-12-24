import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({
  getTelegramLink: vi.fn(),
  startTelegramLink: vi.fn(),
  unlinkTelegram: vi.fn(),
  setTelegramDelivery: vi.fn(),
}));

vi.mock('@/frontend/api/telegram-link', () => api);

import { TelegramLinkRow } from '../telegram-link-row';
import { TELEGRAM_LINK_COPY } from '../telegram-link-copy';

beforeAll(() => {
  if (!('ResizeObserver' in globalThis)) {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
});

beforeEach(() => {
  api.getTelegramLink.mockReset();
  api.startTelegramLink.mockReset();
  api.unlinkTelegram.mockReset();
  api.setTelegramDelivery.mockReset();
  window.open = vi.fn();
});

afterEach(() => cleanup());

describe('TelegramLinkRow', () => {
  it('draws nothing for a guest', () => {
    const { container } = render(<TelegramLinkRow signedIn={false} />);
    expect(container).toBeEmptyDOMElement();
    expect(api.getTelegramLink).not.toHaveBeenCalled();
  });

  it('shows the server-confirmed linked handle', async () => {
    api.getTelegramLink.mockResolvedValue({
      state: 'linked',
      username: 'member',
      linkedAt: '2026-12-23T12:00:00.000Z',
    });
    render(<TelegramLinkRow signedIn />);
    expect(await screen.findByText('مرتبط بـ @member')).toBeTruthy();
  });

  it('shows no status text when the linked account has no username', async () => {
    api.getTelegramLink.mockResolvedValue({
      state: 'linked',
      username: null,
      linkedAt: '2026-12-23T12:00:00.000Z',
      deliverReminders: true,
    });
    render(<TelegramLinkRow signedIn />);
    await waitFor(() => expect(screen.getAllByRole('switch')).toHaveLength(2));
    expect(screen.queryByText(/مرتبط/)).toBeNull();
  });

  it('opens the deep link and shows the pending state after starting', async () => {
    api.getTelegramLink.mockResolvedValue({ state: 'off' });
    api.startTelegramLink.mockResolvedValue({
      state: 'pending',
      expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      deepLink: 'https://t.me/RoyaraqamiaBot?start=code',
    });
    render(<TelegramLinkRow signedIn />);
    const toggle = await screen.findByRole('switch');
    fireEvent.click(toggle);
    await waitFor(() => expect(api.startTelegramLink).toHaveBeenCalled());
    expect(window.open).toHaveBeenCalledWith(
      'https://t.me/RoyaraqamiaBot?start=code',
      '_blank',
      'noopener,noreferrer'
    );
    expect(await screen.findByText(TELEGRAM_LINK_COPY.telegramOpen)).toBeTruthy();
  });

  it('shows the load error when the state cannot be read', async () => {
    api.getTelegramLink.mockRejectedValue(new Error(TELEGRAM_LINK_COPY.telegramLoadError));
    render(<TelegramLinkRow signedIn />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      TELEGRAM_LINK_COPY.telegramLoadError
    );
  });
});

describe('TelegramLinkRow delivery preference', () => {
  it('shows the linked delivery switch and updates it', async () => {
    api.getTelegramLink.mockResolvedValue({
      state: 'linked',
      username: 'member',
      linkedAt: '2026-12-23T12:00:00.000Z',
      deliverReminders: true,
    });
    api.setTelegramDelivery.mockResolvedValue({
      state: 'linked',
      username: 'member',
      linkedAt: '2026-12-23T12:00:00.000Z',
      deliverReminders: false,
    });
    render(<TelegramLinkRow signedIn />);
    await waitFor(() => expect(screen.getAllByRole('switch')).toHaveLength(2));
    const switches = screen.getAllByRole('switch');
    expect(switches[0]).toBeChecked();
    expect(switches[1]).toBeChecked();

    fireEvent.click(switches[1]!);
    await waitFor(() => expect(api.setTelegramDelivery).toHaveBeenCalledWith(false));
    await waitFor(() => expect(screen.getAllByRole('switch')[1]).not.toBeChecked());
  });

  it('shows the delivery error when the update fails', async () => {
    api.getTelegramLink.mockResolvedValue({
      state: 'linked',
      username: 'member',
      linkedAt: '2026-12-23T12:00:00.000Z',
      deliverReminders: true,
    });
    api.setTelegramDelivery.mockRejectedValue(new Error(TELEGRAM_LINK_COPY.deliveryError));
    render(<TelegramLinkRow signedIn />);
    await waitFor(() => expect(screen.getAllByRole('switch')).toHaveLength(2));
    fireEvent.click(screen.getAllByRole('switch')[1]!);
    expect(await screen.findByRole('alert')).toHaveTextContent(TELEGRAM_LINK_COPY.deliveryError);
  });
});
