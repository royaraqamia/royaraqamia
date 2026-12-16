'use client';

import { useEffect, useRef, useState } from 'react';
import { Loader2, MapPin } from 'lucide-react';

import { chatLocationMapUrl } from './chat-location-links';
import { useAuthorizedImageSource } from './use-authorized-image';
import { Button } from '@/frontend/ui/primitives/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/frontend/ui/primitives/dialog';
import type { ChatLocationInput } from '@/shared/contracts/chat';

/**
 * "Send your location" (ADR-0267), the screen WhatsApp and Telegram put behind
 * the attachment sheet: the device's own permission, a map of where the member
 * is, and one button that shares it.
 *
 * The member sees the point before it leaves the device, and only a tap sends
 * it. The map is our own route — the provider's key never reaches the browser —
 * and the preview's image is not stored anywhere.
 *
 * The words arrive as props from the composer's copy source, like the camera's.
 */
export interface ChatLocationLabels {
  title: string;
  locating: string;
  send: string;
  sending: string;
  accuracy: string;
  denied: string;
  unavailable: string;
  timeout: string;
  retry: string;
  preview: string;
  cancel: string;
}

type LocationStatus = 'locating' | 'ready' | 'sending' | 'error';

interface Point {
  latitude: number;
  longitude: number;
  accuracy: number | null;
}

function errorText(error: GeolocationPositionError | null, labels: ChatLocationLabels): string {
  if (!error) return labels.unavailable;
  if (error.code === error.PERMISSION_DENIED) return labels.denied;
  if (error.code === error.TIMEOUT) return labels.timeout;
  return labels.unavailable;
}

export function ChatLocationDialog({
  open,
  onOpenChange,
  conversationId,
  labels,
  onSend,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  conversationId: string;
  labels: ChatLocationLabels;
  /** The composer's own send; the dialog closes either way, and a refusal is
   * the thread's sentence. */
  onSend: (location: ChatLocationInput) => Promise<boolean> | boolean;
}) {
  const [status, setStatus] = useState<LocationStatus>('locating');
  const [point, setPoint] = useState<Point | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [imageFailed, setImageFailed] = useState(false);
  const mapUrl = point
    ? chatLocationMapUrl({
        conversationId,
        latitude: point.latitude,
        longitude: point.longitude,
        zoom: 16,
      })
    : '';
  const map = useAuthorizedImageSource(mapUrl);
  const mapFailed = map.failed || imageFailed;

  const labelsRef = useRef(labels);
  labelsRef.current = labels;

  // The browser's permission prompt is the whole first screen: opening the
  // dialog is the request, and a refusal is a sentence with a way to retry.
  useEffect(() => {
    if (!open) return;
    let live = true;
    setStatus('locating');
    setError(null);
    setPoint(null);
    setImageFailed(false);

    if (!navigator.geolocation) {
      setStatus('error');
      setError(labelsRef.current.unavailable);
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (!live) return;
        setPoint({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: Number.isFinite(position.coords.accuracy)
            ? Math.round(position.coords.accuracy)
            : null,
        });
        setStatus('ready');
      },
      (failure) => {
        if (!live) return;
        setError(errorText(failure, labelsRef.current));
        setStatus('error');
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 }
    );

    return () => {
      live = false;
    };
  }, [open, attempt]);

  async function send() {
    if (!point || status === 'sending') return;
    setStatus('sending');
    await onSend({
      latitude: point.latitude,
      longitude: point.longitude,
      accuracy: point.accuracy,
    });
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-bold text-foreground">
            <MapPin size={18} className="text-primary" aria-hidden />
            {labels.title}
          </DialogTitle>
          <DialogDescription className="sr-only">{labels.preview}</DialogDescription>
        </DialogHeader>

        {status === 'locating' ? (
          <div
            role="status"
            className="flex min-h-40 flex-col items-center justify-center gap-3 rounded-xl border border-border/60 bg-muted/30 px-4 text-center"
          >
            <Loader2 size={22} className="animate-spin text-primary" aria-hidden />
            <p className="text-xs text-muted-foreground">{labels.locating}</p>
          </div>
        ) : status === 'error' ? (
          <div className="flex min-h-40 flex-col items-center justify-center gap-3 rounded-xl border border-border/60 bg-muted/30 px-4 text-center">
            <MapPin size={22} className="text-muted-foreground" aria-hidden />
            <p className="text-xs leading-relaxed text-muted-foreground">{error}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAttempt((value) => value + 1)}
            >
              {labels.retry}
            </Button>
          </div>
        ) : point ? (
          <div className="space-y-2">
            <span className="block overflow-hidden rounded-xl border border-border/60 bg-muted/40">
              {mapFailed ? (
                <span className="flex aspect-[2/1] w-full items-center justify-center px-3 text-center text-[11px] text-muted-foreground">
                  {labels.preview}
                </span>
              ) : map.src ? (
                <img
                  src={map.src}
                  alt={labels.preview}
                  className="aspect-[2/1] w-full object-cover"
                  onError={() => setImageFailed(true)}
                />
              ) : (
                <span aria-hidden="true" className="block aspect-[2/1] w-full" />
              )}
            </span>
            <p dir="ltr" className="font-digits text-center text-xs text-muted-foreground">
              {point.latitude.toFixed(5)}, {point.longitude.toFixed(5)}
            </p>
            {/* The free map plan's own credit, under the preview it draws. */}
            <p dir="ltr" className="text-center text-[9px] text-muted-foreground/60">
              © OpenStreetMap · Powered by Geoapify
            </p>
            {point.accuracy !== null ? (
              <p className="text-center text-[11px] text-muted-foreground/80">
                {labels.accuracy.replace('{meters}', String(point.accuracy))}
              </p>
            ) : null}
          </div>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            {labels.cancel}
          </Button>
          <Button
            type="button"
            variant="hero"
            disabled={status !== 'ready' || !point}
            onClick={() => void send()}
          >
            {status === 'sending' ? (
              <>
                <Loader2 size={14} className="animate-spin" aria-hidden />
                {labels.sending}
              </>
            ) : (
              labels.send
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
