'use client';

import dynamic from 'next/dynamic';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { cn } from '@/frontend/shared/cn';
import { formatAttachmentSize } from '@/frontend/shared/format-bytes';
import { peaksOf } from '@/frontend/state/chats/use-voice-recorder';
import { FILE_VIEWER_INLINE_COPY } from '@/frontend/ui/viewer/file-viewer-inline-copy';
import { fileViewerKind, type FileViewerItem } from '@/shared/contracts/file-viewer';
import { CHAT_VOICE_NOTE_SAMPLE_RATE, chatAttachmentIsAudio } from '@/shared/contracts/chat';
import { formatVoiceDuration, VOICE_COPY } from './voice-copy';

/**
 * The viewer owns PDF.js, Highlight.js and the gesture code. A composer must
 * not pay for that on first paint: the chunk is fetched on the first preview
 * tap, the same seam the thread and the assistant panel use (ADR-0246).
 */
const FileViewer = dynamic(
  () => import('@/frontend/ui/viewer/file-viewer').then((module) => module.FileViewer),
  { ssr: false }
);

/** The bars a staged clip's shape is drawn with. */
const PREVIEW_BARS = 28;

/**
 * A staged file stays on the device until the message is sent. The object URL
 * belongs to the preview that made it: removing the chip or sending the draft
 * unmounts this component, and the cleanup below returns the blob.
 */
function usePreviewUrl(file: File, enabled: boolean): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || typeof URL.createObjectURL !== 'function') return;
    const made = URL.createObjectURL(file);
    setUrl(made);
    return () => {
      if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(made);
    };
  }, [file, enabled]);

  return url;
}

/**
 * The clip's shape, decoded once from the local bytes. A clip that cannot be
 * decoded still plays in the viewer, so a failed decode only leaves flat bars.
 */
function useAudioPeaks(file: File, enabled: boolean): number[] {
  const [peaks, setPeaks] = useState<number[]>([]);

  useEffect(() => {
    if (!enabled || typeof AudioContext === 'undefined') return;
    let live = true;
    setPeaks([]);
    const context = new AudioContext();
    void file
      .arrayBuffer()
      .then((bytes) => context.decodeAudioData(bytes))
      .then((decoded) => {
        if (live) setPeaks(peaksOf(decoded.getChannelData(0), PREVIEW_BARS));
      })
      .catch(() => undefined)
      .finally(() => void context.close());
    return () => {
      live = false;
    };
  }, [file, enabled]);

  return peaks;
}

/**
 * What a member sees before sending: a picture, a video's first frame, a
 * clip's shape or a chip. The kind comes from the viewer's exact allowlist, so
 * an SVG named as a picture stays a chip and never takes the image path.
 */
export function StagedFilePreview({
  file,
  icon,
  onOpen,
}: {
  file: File;
  /** The chip's glyph, owned by the parity-checked control beside this module. */
  icon: ReactNode;
  onOpen: () => void;
}) {
  const kind = fileViewerKind(file.type, file.name);
  const url = usePreviewUrl(file, kind === 'image' || kind === 'video');
  const peaks = useAudioPeaks(file, kind === 'audio');
  const audio = kind === 'audio';
  const bars = peaks.length > 0 ? peaks : new Array<number>(PREVIEW_BARS).fill(0.15);

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${FILE_VIEWER_INLINE_COPY.open} ${file.name}`}
      className="flex min-w-0 items-center gap-1.5 rounded-lg bg-muted/60 px-1.5 py-1 text-[11px] text-foreground/80 hover:bg-muted"
    >
      {icon}
      {kind === 'image' && url ? (
        <img src={url} alt={file.name} className="size-8 shrink-0 rounded object-cover" />
      ) : kind === 'video' && url ? (
        <video
          src={`${url}#t=0.1`}
          aria-label={file.name}
          preload="metadata"
          muted
          playsInline
          className="h-8 w-12 shrink-0 rounded object-cover"
        />
      ) : audio ? (
        <span data-chat-waveform aria-hidden className="flex h-8 shrink-0 items-end gap-px">
          {bars.map((peak, index) => (
            <span
              key={index}
              className={cn(
                'w-0.5 rounded-full bg-foreground/60',
                peak > 0.75 ? 'h-8' : peak > 0.5 ? 'h-6' : peak > 0.25 ? 'h-4' : 'h-2'
              )}
            />
          ))}
        </span>
      ) : null}
      <span className="min-w-0 truncate">{audio ? VOICE_COPY.voiceNote : file.name}</span>
      <span className="font-digits shrink-0 tabular-nums text-muted-foreground/70" dir="ltr">
        {audio && chatAttachmentIsAudio(file.type)
          ? formatVoiceDuration(wavDurationMs(file.size))
          : formatAttachmentSize(file.size)}
      </span>
    </button>
  );
}

/**
 * The staged gallery in the same reader a sent file uses. A URL is minted only
 * when the viewer asks for one and every URL it made is returned on close —
 * the preview's own URL is owned by `usePreviewUrl` above, not by this cache.
 */
export function StagedFileViewer({
  files,
  index,
  onIndexChange,
  onClose,
  onRemoveFile,
}: {
  files: File[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  onRemoveFile: (index: number) => void;
}) {
  const created = useRef<string[]>([]);

  useEffect(
    () => () => {
      const urls = created.current;
      created.current = [];
      if (typeof URL.revokeObjectURL === 'function') {
        for (const url of urls) URL.revokeObjectURL(url);
      }
    },
    []
  );

  const items = useMemo<FileViewerItem[]>(
    () =>
      files.map((file, at) => ({
        id: `staged-${at}-${file.name}-${file.size}`,
        fileName: file.name,
        mimeType: file.type,
        byteSize: file.size,
        resolveUrl: async () => {
          if (typeof URL.createObjectURL !== 'function') return null;
          const url = URL.createObjectURL(file);
          created.current.push(url);
          return url;
        },
      })),
    [files]
  );

  return (
    <FileViewer
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      items={items}
      index={index}
      onIndexChange={onIndexChange}
      onRemove={(item) => {
        const at = items.findIndex((candidate) => candidate.id === item.id);
        if (at < 0) return;
        onRemoveFile(at);
        if (files.length === 1) onClose();
        else if (index >= files.length - 1) onIndexChange(files.length - 2);
      }}
    />
  );
}

/**
 * The staged list, loaded only once a member actually stages something. The
 * composer's first paint — including the assistant panel that warms up on
 * other routes — never pays for the waveform or the viewer loader.
 */
export function StagedAttachmentList({
  files,
  icon,
  removeIcon,
  removeLabel,
  onRemoveFile,
}: {
  files: File[];
  icon: (file: File) => ReactNode;
  removeIcon: ReactNode;
  removeLabel: (name: string) => string;
  onRemoveFile: (index: number) => void;
}) {
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  function remove(index: number) {
    onRemoveFile(index);
    if (viewerIndex === null) return;
    if (index < viewerIndex) setViewerIndex(viewerIndex - 1);
    else if (files.length === 1) setViewerIndex(null);
    else setViewerIndex(Math.min(viewerIndex, files.length - 2));
  }

  return (
    <>
      <ul className="flex flex-wrap gap-1.5">
        {files.map((file, index) => (
          <li
            key={`${file.name}-${index}`}
            className="flex max-w-64 items-center gap-1 rounded-lg bg-muted/60 px-1.5 py-1 text-[11px] text-foreground/80"
          >
            <StagedFilePreview file={file} icon={icon(file)} onOpen={() => setViewerIndex(index)} />
            <button
              type="button"
              onClick={() => remove(index)}
              aria-label={removeLabel(file.name)}
              className="shrink-0 rounded p-0.5 hover:text-destructive"
            >
              {removeIcon}
            </button>
          </li>
        ))}
      </ul>
      {viewerIndex !== null && viewerIndex < files.length && (
        <StagedFileViewer
          files={files}
          index={viewerIndex}
          onIndexChange={setViewerIndex}
          onClose={() => setViewerIndex(null)}
          onRemoveFile={remove}
        />
      )}
    </>
  );
}

/** A WAV's length from its size alone: 24 kHz mono, 16 bits. */
function wavDurationMs(bytes: number): number {
  return (bytes / (CHAT_VOICE_NOTE_SAMPLE_RATE * 2)) * 1_000;
}
