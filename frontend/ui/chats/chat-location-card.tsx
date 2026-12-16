'use client';

import { useEffect, useState } from 'react';

import { chatLocationMapUrl, chatLocationMapsUrl } from './chat-location-links';
import { CHAT_THREAD_COPY } from './chat-thread-copy';
import { useAuthorizedImageSource } from './use-authorized-image';
import type { ChatLocation } from '@/shared/contracts/chat';
import { cn } from '@/frontend/shared/cn';

/**
 * A shared point in the thread (ADR-0267): the map, the place it names, and one
 * tap that hands the point to the phone's own map app.
 *
 * The image is our own route, not the provider's URL, so the key stays on the
 * server and the map stops existing when the line does. When the image cannot
 * load — no key, an outage, an offline tab — the card still names the
 * coordinates and keeps the same door, because the point is the message.
 */
export function ChatLocationCard({
  conversationId,
  messageId,
  location,
  mine,
}: {
  conversationId: string;
  messageId: string;
  location: ChatLocation;
  /** Draws the label in the bubble's own ink; the card is not a second bubble. */
  mine: boolean;
}) {
  const mapUrl = chatLocationMapUrl({ conversationId, messageId });
  const map = useAuthorizedImageSource(mapUrl);
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => setImageFailed(false), [mapUrl]);
  const mapFailed = map.failed || imageFailed;
  const label = location.label?.trim() || null;

  return (
    <a
      href={chatLocationMapsUrl(location)}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        'mt-1 block w-full min-w-[220px] overflow-hidden rounded-xl ring-1 transition-safe',
        'focus-visible:ring-2 focus-visible:ring-primary/50',
        mine ? 'bg-black/10 ring-black/10' : 'bg-background/50 ring-border/60'
      )}
    >
      {mapFailed ? (
        <span className="flex aspect-[2/1] w-full items-center justify-center bg-muted/50 px-3 text-center text-[11px] opacity-70">
          {CHAT_THREAD_COPY.locationMapFailed}
        </span>
      ) : map.src ? (
        <img
          src={map.src}
          alt={CHAT_THREAD_COPY.locationShared}
          loading="lazy"
          className="aspect-[2/1] w-full object-cover"
          onError={() => setImageFailed(true)}
        />
      ) : (
        <span aria-hidden="true" className="block aspect-[2/1] w-full bg-muted/50" />
      )}
      <span className="block px-2.5 pb-1.5 pt-1.5">
        {label ? (
          <span dir="auto" className="line-clamp-2 block text-xs font-medium leading-snug">
            {label}
          </span>
        ) : (
          <span dir="ltr" className="font-digits block text-xs font-medium opacity-90">
            {location.latitude.toFixed(5)}, {location.longitude.toFixed(5)}
          </span>
        )}
        {/*
          One line for the door, one for the credit. Side by side they had no
          room in a narrow bubble: "فتح في الخرائط" broke after three words and
          the arrow fell onto a line of its own. The credit is never shortened —
          the free map plan requires it in full — so the two stack instead.
        */}
        <span className="mt-1 block space-y-0.5 text-[11px] opacity-70">
          <span className="block font-medium">{CHAT_THREAD_COPY.locationOpenMaps} ↗</span>
          {/* The free plan's own credit, beside the map it draws (ADR-0267). */}
          <span dir="ltr" className="block text-[9px]">
            © OpenStreetMap · Powered by Geoapify
          </span>
        </span>
      </span>
    </a>
  );
}
