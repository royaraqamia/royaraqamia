import type { FileViewerKind } from '@/shared/contracts/file-viewer';

/** A file's own extension is a better label than a MIME string a member cannot read. */
const FALLBACK: Record<FileViewerKind, string> = {
  image: 'IMG',
  audio: 'AUDIO',
  video: 'VIDEO',
  pdf: 'PDF',
  document: 'DOC',
  code: 'TXT',
  file: 'FILE',
};

const ARCHIVE_EXTENSIONS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'tgz']);

function extensionOf(fileName: string): string {
  const name = fileName.split(/[\\/]/).pop() ?? '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** A short, Latin label for the format chip. Never a sentence, never user copy. */
export function previewTypeLabel(fileName: string, kind: FileViewerKind): string {
  const extension = extensionOf(fileName).replace(/[^a-z0-9]/g, '');
  if (!extension || extension.length > 5) return FALLBACK[kind];
  return extension.toUpperCase();
}

export function previewIsArchive(fileName: string): boolean {
  return ARCHIVE_EXTENSIONS.has(extensionOf(fileName));
}
