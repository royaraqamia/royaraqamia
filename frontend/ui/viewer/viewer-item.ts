import type { FileViewerItem } from '@/shared/contracts/file-viewer';

/**
 * One picture's address and its words, as a server component can hand them over.
 * `FileViewerItem.resolveUrl` is a function and cannot cross that boundary, so
 * the client side builds the item with the helper below.
 */
export interface ViewerImageSource {
  url: string;
  alt: string;
}

/**
 * The extension decides only the MIME the viewer classifies. SVG and HTML keep
 * their real types here: `fileViewerKind` sends them to the file/code renderer,
 * never to the image one (issue #1852, ADR-0246).
 */
const MIME_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  html: 'text/html',
  htm: 'text/html',
};

function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function pathOf(url: string): { path: string; query: string } {
  try {
    const parsed = new URL(url, 'https://localhost');
    return { path: parsed.pathname, query: parsed.searchParams.get('url') ?? '' };
  } catch {
    return { path: url, query: '' };
  }
}

/** The file name a viewer header can show for a picture in a post. */
export function viewerItemFromImage(source: ViewerImageSource): FileViewerItem {
  const { path, query } = pathOf(source.url);
  const fromQuery = query ? pathOf(query).path : '';
  const candidate = decoded((path !== '/' ? path : fromQuery).split('/').pop() ?? '');
  const fileName = candidate || source.alt || 'image';
  const dot = fileName.lastIndexOf('.');
  const extension = dot > 0 ? fileName.slice(dot + 1).toLowerCase() : '';

  return {
    id: `image:${source.url}`,
    fileName,
    mimeType: MIME_BY_EXTENSION[extension] ?? 'application/octet-stream',
    byteSize: 0,
    resolveUrl: async () => source.url,
  };
}

/**
 * Text the page already holds — a coding diff, a command's output — enters the
 * same reader as an attachment. The object URL is minted when the reader asks
 * for bytes and returned through `release` when the door closes; nothing is
 * written to device storage (ADR-0246).
 */
export function viewerItemFromText(
  text: string,
  fileName: string,
  mimeType: string
): { item: FileViewerItem; release: () => void } {
  const created: string[] = [];
  return {
    item: {
      id: `text:${fileName}:${text.length}`,
      fileName,
      mimeType,
      // The reader's own pessimistic measure; the Blob is made only on open.
      byteSize: text.length * 2,
      resolveUrl: async () => {
        if (typeof URL.createObjectURL !== 'function') return null;
        const url = URL.createObjectURL(new Blob([text], { type: mimeType }));
        created.push(url);
        return url;
      },
    },
    release: () => {
      for (const url of created.splice(0)) {
        if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
      }
    },
  };
}

const MARKDOWN_IMAGE = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

function normalizedUrl(url: string): string {
  const clean = url.trim();
  try {
    return decodeURIComponent(clean);
  } catch {
    return clean;
  }
}

/** Which picture in the post's own gallery this address names. */
export function viewerImageIndexOf(sources: ViewerImageSource[], url: string): number {
  const exact = sources.findIndex((source) => source.url === url);
  if (exact >= 0) return exact;
  const wanted = normalizedUrl(url);
  return Math.max(
    0,
    sources.findIndex((source) => normalizedUrl(source.url) === wanted)
  );
}

/**
 * The post's own pictures, in reading order: the cover first, then the images
 * in its text. A feed card and the full post hand the same list to the viewer,
 * so swiping never walks into the next card (issue #2227).
 */
export function markdownImageSources(
  content: string | null | undefined,
  cover?: string | null,
  fallbackAlt = ''
): ViewerImageSource[] {
  const sources: ViewerImageSource[] = [];
  const seen = new Set<string>();
  const add = (url: string | null | undefined, alt: string) => {
    const clean = url?.trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    sources.push({ url: clean, alt: alt.trim() || fallbackAlt || 'image' });
  };

  add(cover, fallbackAlt);
  if (content) {
    for (const match of content.matchAll(MARKDOWN_IMAGE)) {
      add(match[2], match[1] ?? '');
    }
  }
  return sources;
}
