'use client';

/**
 * Video uses the browser's own player: native fullscreen, seek, captions and
 * hardware decode are faster and more reliable than anything a page can
 * rebuild. The URL is short-lived and is fetched with a range request by the
 * player, so a long clip never sits in the page's memory.
 */
export function ViewerVideo({ url, name }: { url: string; name: string }) {
  return (
    <div className="flex h-full w-full items-center justify-center p-2">
      <video
        src={url}
        controls
        playsInline
        preload="metadata"
        aria-label={name}
        className="max-h-full max-w-full rounded-lg bg-black"
      />
    </div>
  );
}
