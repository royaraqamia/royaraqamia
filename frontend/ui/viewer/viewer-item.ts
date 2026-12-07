import { chatMediaFileName } from '@/shared/contracts/chat-media-file-name';
import type { ChatMedia } from '@/shared/contracts/chat-media';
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

/** A member-paid picture or clip: the descriptor already carries the exact MIME. */
export function viewerItemFromChatMedia(media: ChatMedia): FileViewerItem {
  return {
    id: `media:${media.url}`,
    fileName: chatMediaFileName(media),
    mimeType: media.mimeType,
    byteSize: 0,
    resolveUrl: async () => media.url,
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
