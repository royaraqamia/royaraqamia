'use client';

import dynamic from 'next/dynamic';
import { useCallback, useMemo, useState } from 'react';

import type { FileViewerItem } from '@/shared/contracts/file-viewer';
import {
  nativeFileViewerDoorsEnabled,
  openInNativeFileViewer,
} from '@/frontend/shared/file-viewer/native-viewer';

/**
 * The overlay carries the reader, its forward dialog and PDF.js/Highlight.js.
 * A surface that exports a file pays for none of that until the file is opened.
 */
const ViewerOverlay = dynamic(() => import('./viewer-overlay').then((m) => m.ViewerOverlay), {
  ssr: false,
});

/**
 * A file a product just made. Its bytes live in memory (text) or in the data
 * URL the generator itself produced (a raster QR): nothing is written to a
 * device, and the URL is resolved only when the reader asks for it (ADR-0246).
 */
export interface GeneratedFileSource {
  id: string;
  fileName: string;
  mimeType: string;
  /** The text of a CSV/JSON export. Mutually exclusive with `url`. */
  content?: string;
  /** A data URL of a locally generated raster, never an uploaded document. */
  url?: string;
}

/** A data URL is fetched by the code renderer and shown by the image renderer. */
export function generatedFileUrl(source: GeneratedFileSource): string | null {
  if (source.url) return source.url;
  if (source.content === undefined) return null;
  const mime = source.mimeType.trim().toLowerCase().split(';')[0] || 'text/plain';
  const charset = mime.startsWith('text/') ? ';charset=utf-8' : '';
  return `data:${mime}${charset},${encodeURIComponent(source.content)}`;
}

export function generatedFileItem(source: GeneratedFileSource): FileViewerItem {
  return {
    id: source.id,
    fileName: source.fileName,
    mimeType: source.mimeType,
    byteSize: source.content?.length ?? 0,
    resolveUrl: async () => generatedFileUrl(source),
  };
}

/**
 * The reader's download action saves the bytes under the generated file's own
 * name. It uses the data URL directly, so even the explicit download writes no
 * intermediate file and creates no object URL the viewer has to revoke.
 */
function downloadGenerated(item: FileViewerItem) {
  return item.resolveUrl().then((url) => {
    if (!url) return;
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = item.fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  });
}

export function GeneratedFileViewer({
  file,
  onClose,
}: {
  file: GeneratedFileSource | null;
  onClose: () => void;
}) {
  const item = useMemo(() => (file ? generatedFileItem(file) : null), [file]);
  if (!item) return null;

  return (
    <ViewerOverlay
      items={[item]}
      index={0}
      onIndexChange={() => {}}
      onClose={onClose}
      onDownload={downloadGenerated}
    />
  );
}

/** One door per surface: a tap opens the file in the shared reader. */
export function useGeneratedFileViewer() {
  const [file, setFile] = useState<GeneratedFileSource | null>(null);
  const open = useCallback((source: GeneratedFileSource) => {
    const item = generatedFileItem(source);
    if (!nativeFileViewerDoorsEnabled()) {
      setFile(source);
      return;
    }
    void openInNativeFileViewer(item).then((opened) => {
      if (!opened) setFile(source);
    });
  }, []);
  const close = useCallback(() => setFile(null), []);
  return { open, close, viewer: <GeneratedFileViewer file={file} onClose={close} /> };
}
