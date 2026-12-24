'use client';

import { useCallback, useEffect, useState } from 'react';
import { Send } from 'lucide-react';

import {
  getTelegramLink,
  setTelegramDelivery,
  startTelegramLink,
  unlinkTelegram,
} from '@/frontend/api/telegram-link';
import { cn } from '@/frontend/shared/cn';
import { Switch } from '@/frontend/ui/primitives/switch';
import { ConfirmDialog } from '@/frontend/ui/shared/confirm-dialog';
import type { TelegramLinkStatus } from '@/shared/contracts/telegram-link';
import { TELEGRAM_LINK_COPY } from './telegram-link-copy';
import { rowClasses } from './row-classes';

const PENDING_POLL_MS = 5_000;

function minutesLeft(expiresAt: string | undefined): number {
  if (!expiresAt) return 0;
  const diff = Date.parse(expiresAt) - Date.now();
  return Number.isFinite(diff) ? Math.max(0, Math.ceil(diff / 60_000)) : 0;
}

/**
 * The account's Telegram link row (ADR 0301). A switch draws the link state,
 * but the state itself is the server's link row: it stays off until the bot
 * receives a valid `/start`, a pending deep link is shown with its expiry and
 * a way to regenerate it, and unlinking asks first and takes effect at once.
 */
export function TelegramLinkRow({ signedIn }: { signedIn: boolean }) {
  const [status, setStatus] = useState<TelegramLinkStatus | null>(null);
  const [deepLink, setDeepLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const statusState = status?.state;

  const refresh = useCallback(async () => {
    try {
      setStatus(await getTelegramLink());
      setFailed(null);
    } catch (error) {
      setFailed(
        error instanceof Error && error.message
          ? error.message
          : TELEGRAM_LINK_COPY.telegramLoadError
      );
    }
  }, []);

  useEffect(() => {
    if (!signedIn) return;
    void refresh();
  }, [signedIn, refresh]);

  useEffect(() => {
    if (!signedIn || statusState !== 'pending') return;
    const timer = window.setInterval(() => void refresh(), PENDING_POLL_MS);
    return () => window.clearInterval(timer);
  }, [signedIn, statusState, refresh]);

  if (!signedIn) return null;

  async function start() {
    setBusy(true);
    setFailed(null);
    try {
      const next = await startTelegramLink();
      setStatus(next);
      if (next.deepLink) {
        setDeepLink(next.deepLink);
        window.open(next.deepLink, '_blank', 'noopener,noreferrer');
      }
    } catch (error) {
      setFailed(
        error instanceof Error && error.message ? error.message : TELEGRAM_LINK_COPY.telegramError
      );
    } finally {
      setBusy(false);
    }
  }

  async function updateDelivery(next: boolean) {
    setBusy(true);
    setFailed(null);
    try {
      setStatus(await setTelegramDelivery(next));
    } catch (error) {
      setFailed(
        error instanceof Error && error.message ? error.message : TELEGRAM_LINK_COPY.deliveryError
      );
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setConfirmOpen(false);
    setBusy(true);
    setFailed(null);
    try {
      setStatus(await unlinkTelegram());
      setDeepLink(null);
    } catch (error) {
      setFailed(
        error instanceof Error && error.message ? error.message : TELEGRAM_LINK_COPY.telegramError
      );
    } finally {
      setBusy(false);
    }
  }

  const pendingMinutes = status?.state === 'pending' ? minutesLeft(status.expiresAt) : 0;
  const pendingExpired = status?.state === 'pending' && pendingMinutes <= 0;

  return (
    <>
      <div className={cn(rowClasses, 'flex-wrap gap-y-2')}>
        <span className="flex items-center gap-2.5">
          <Send aria-hidden="true" className="w-4 h-4 shrink-0 text-primary" />
          <span>{TELEGRAM_LINK_COPY.telegramTitle}</span>
        </span>

        <span className="mr-auto inline-flex items-center gap-2 text-sm">
          <span
            className={
              status?.state === 'linked' ? 'font-bold text-foreground' : 'text-muted-foreground'
            }
          >
            {status?.state === 'linked'
              ? status.username
                ? TELEGRAM_LINK_COPY.telegramLinked.replace('{handle}', `@${status.username}`)
                : TELEGRAM_LINK_COPY.telegramLinkedNoHandle
              : status?.state === 'pending'
                ? pendingExpired
                  ? TELEGRAM_LINK_COPY.telegramPendingExpired
                  : TELEGRAM_LINK_COPY.telegramPending.replace('{minutes}', String(pendingMinutes))
                : TELEGRAM_LINK_COPY.telegramOff}
          </span>
          <Switch
            checked={status?.state === 'linked'}
            label={TELEGRAM_LINK_COPY.telegramTitle}
            onChange={(next) => {
              if (next) void start();
              else setConfirmOpen(true);
            }}
            disabled={busy || !status}
          />
        </span>

        {status?.state === 'pending' && (
          <span className="flex w-full flex-wrap items-center gap-2 text-xs">
            {deepLink && (
              <a
                href={deepLink}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary underline underline-offset-4"
              >
                {TELEGRAM_LINK_COPY.telegramOpen}
              </a>
            )}
            <button
              type="button"
              onClick={() => void start()}
              disabled={busy}
              className="text-muted-foreground underline underline-offset-4 hover:text-foreground disabled:opacity-50"
            >
              {TELEGRAM_LINK_COPY.telegramRegenerate}
            </button>
          </span>
        )}

        {status?.state === 'linked' && (
          <span className="flex w-full items-center justify-between gap-2 pt-1 text-xs text-muted-foreground">
            <span>{TELEGRAM_LINK_COPY.deliverReminders}</span>
            <Switch
              checked={status.deliverReminders !== false}
              label={TELEGRAM_LINK_COPY.deliverReminders}
              onChange={(next) => void updateDelivery(next)}
              disabled={busy}
            />
          </span>
        )}

        {failed && (
          <span className="w-full text-xs text-destructive" role="alert">
            {failed}
          </span>
        )}
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title={TELEGRAM_LINK_COPY.telegramDisconnectTitle}
        message={TELEGRAM_LINK_COPY.telegramDisconnectMessage}
        confirmLabel={TELEGRAM_LINK_COPY.telegramDisconnect}
        cancelLabel={TELEGRAM_LINK_COPY.cancel}
        onConfirm={() => void disconnect()}
        onCancel={() => setConfirmOpen(false)}
        variant="danger"
      />
    </>
  );
}
