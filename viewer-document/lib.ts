export interface FrontmatterResult {
  data: Array<[string, string]>;
  body: string;
}

/** Reads a simple leading YAML frontmatter block without executing anything. */
export function parseFrontmatter(input: string): FrontmatterResult {
  const normalized = input.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
  const lines = normalized.split('\n');
  if (lines[0]?.trim() !== '---') return { data: [], body: normalized };
  let end = -1;
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index]?.trim() === '---') {
      end = index;
      break;
    }
  }
  if (end < 0) return { data: [], body: normalized };
  const data: Array<[string, string]> = [];
  for (const line of lines.slice(1, end)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const colon = trimmed.indexOf(':');
    if (colon <= 0) continue;
    const key = trimmed.slice(0, colon).trim();
    let value = trimmed.slice(colon + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    if (key) data.push([key, value]);
  }
  return {
    data,
    body: lines
      .slice(end + 1)
      .join('\n')
      .replace(/^\n+/, ''),
  };
}

/**
 * Resolves a relative Markdown/document asset under the same session token to
 * the streamer's raw sibling path. Remote, protocol-relative, root-absolute
 * and traversal paths are refused (and the renderer shows a placeholder).
 */
export function relativeAssetUrl(src: string): string | null {
  const value = src.trim();
  if (!value) return null;
  if (value.startsWith('#')) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith('//')) return null;
  if (value.startsWith('/')) return null;
  const path = value.split(/[?#]/)[0] ?? '';
  const segments = path.split('/');
  if (segments.length === 0) return null;
  const encoded: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || segment.includes('\\')) return null;
    encoded.push(encodeURIComponent(segment));
  }
  return `../raw/${encoded.join('/')}`;
}

export function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let at = 0;
  while (true) {
    const found = haystack.indexOf(needle, at);
    if (found < 0) return count;
    count += 1;
    at = found + needle.length;
  }
}

export const DOCUMENT_TEXT = {
  ar: {
    rendered: 'المعروض',
    source: 'المصدر',
    outline: 'الفهرس',
    search: 'بحث',
    searchPlaceholder: 'ابحث في النص…',
    noResults: 'لا نتائج.',
    results: 'نتائج: ',
    previous: 'السابق',
    next: 'التالي',
    close: 'إغلاق',
    frontmatter: 'بيانات المستند',
    preview: 'معاينة',
    truncated: 'اقتُطع جزء من المستند لأن حجمه أكبر من حد المعاينة.',
    emptyOffice: 'لا يوجد نص قابل للعرض في هذا المستند.',
    officeError: 'تعذّرت قراءة المستند. قد يكون تالفًا أو محميًّا.',
    loading: 'جاري تجهيز المعاينة…',
    blockedImage: 'صورة محجوبة',
    diagramLoading: 'جاري رسم المخطط…',
    diagramError: 'تعذّر رسم المخطط؛ يظهر المصدر.',
    mathError: 'صيغة رياضية غير صالحة',
    pdfError: 'تعذّر عرض مستند PDF.',
    pdfLabel: 'عارض PDF',
  },
  en: {
    rendered: 'Rendered',
    source: 'Source',
    outline: 'Outline',
    search: 'Search',
    searchPlaceholder: 'Search text…',
    noResults: 'No results.',
    results: 'Results: ',
    previous: 'Previous',
    next: 'Next',
    close: 'Close',
    frontmatter: 'Document metadata',
    preview: 'Preview',
    truncated: 'Part of the document was cut because it exceeds the preview limit.',
    emptyOffice: 'This document has no displayable text.',
    officeError: 'This document couldn’t be read. It may be damaged or protected.',
    loading: 'Preparing preview…',
    blockedImage: 'Image blocked',
    diagramLoading: 'Drawing diagram…',
    diagramError: 'Couldn’t draw the diagram; showing its source.',
    mathError: 'Invalid math expression',
    pdfError: 'This PDF couldn’t be displayed.',
    pdfLabel: 'PDF viewer',
  },
} as const;

export type DocumentLanguage = keyof typeof DOCUMENT_TEXT;
