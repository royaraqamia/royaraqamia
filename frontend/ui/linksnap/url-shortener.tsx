'use client';

import { SingleUrlShortener } from './single-url-shortener';

interface UrlShortenerProps {
  token: string | null;
  /** Remembered identity drives the member face even when no live token exists offline. */
  signedIn?: boolean;
  onLinkCreated?: () => void;
}

export function UrlShortener({
  token,
  signedIn = Boolean(token),
  onLinkCreated,
}: UrlShortenerProps) {
  return (
    <div
      data-visual="card"
      className="w-full bg-card p-5 sm:p-8 rounded-3xl border border-border shadow-elevated card-lift"
    >
      <SingleUrlShortener token={token} signedIn={signedIn} onLinkCreated={onLinkCreated} />
    </div>
  );
}
