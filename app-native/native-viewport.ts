/**
 * The bundled documents' viewport.
 *
 * `app/layout.tsx` exports `interactiveWidget: 'resizes-content'` and
 * `maximumScale: 5`, so the layout viewport shrinks with the keyboard and a
 * full-height dialog keeps its footer above it. A bundled entry's static
 * `index.html` repeats the viewport meta by hand; this brings every entry to
 * the same declaration as the site, without a second copy per document.
 */

const VIEWPORT_META = /<meta\s+name="viewport"\s+content="([^"]*)"\s*\/?>/i;

export function mergeNativeViewport(content: string): string {
  const tokens = content
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const has = (name: string) =>
    tokens.some((token) => token.toLowerCase().startsWith(`${name.toLowerCase()}=`));

  if (!has('maximum-scale')) tokens.push('maximum-scale=5');
  if (!has('interactive-widget')) tokens.push('interactive-widget=resizes-content');
  return tokens.join(', ');
}

export function injectNativeViewport(html: string): string {
  return html.replace(
    VIEWPORT_META,
    (_match, content: string) =>
      `<meta name="viewport" content="${mergeNativeViewport(content)}" />`
  );
}
