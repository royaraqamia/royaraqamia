import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import 'katex/dist/katex.min.css';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

import { markdownHeadings, remarkHeadingIds } from '@/shared/markdown/heading-ids';
import { DOCUMENT_TEXT, parseFrontmatter, relativeAssetUrl, type DocumentLanguage } from './lib';
import { readOfficePreview, type OfficePreview } from './office';
import './styles.css';

// The minimum WebView floor is 111, while PDF.js 6.x uses newer built-ins.
// Patch the two helpers it relies on before its worker/main bundles load; the
// fallback path would otherwise throw only on older devices.
const mapPrototype = Map.prototype as unknown as Map<unknown, unknown> & {
  getOrInsert?: (key: unknown, value: unknown) => unknown;
  getOrInsertComputed?: (key: unknown, compute: (key: unknown) => unknown) => unknown;
};
if (typeof mapPrototype.getOrInsert !== 'function') {
  mapPrototype.getOrInsert = function (key, value) {
    if (!this.has(key)) this.set(key, value);
    return this.get(key);
  };
}
if (typeof mapPrototype.getOrInsertComputed !== 'function') {
  mapPrototype.getOrInsertComputed = function (key, compute) {
    if (!this.has(key)) this.set(key, compute(key));
    return this.get(key);
  };
}
if (typeof Promise.withResolvers !== 'function') {
  Promise.withResolvers = function <T>() {
    let resolve!: (value: T | PromiseLike<T>) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
}

type Theme = 'dark' | 'light';

function MermaidDiagram({
  code,
  lang,
  theme,
}: {
  code: string;
  lang: DocumentLanguage;
  theme: Theme;
}) {
  const [svg, setSvg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const t = DOCUMENT_TEXT[lang];

  useEffect(() => {
    let cancelled = false;
    setSvg(null);
    setFailed(false);
    void (async () => {
      try {
        const mod = await import('mermaid');
        const mermaid = mod.default;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: theme === 'dark' ? 'dark' : 'default',
        });
        const id = `document-mermaid-${Math.random().toString(36).slice(2, 10)}`;
        const result = await mermaid.render(id, code);
        if (!cancelled) setSvg(result.svg);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, theme]);

  if (failed) {
    return (
      <pre className="mermaid-fallback" dir="ltr">
        <code>{code}</code>
      </pre>
    );
  }
  if (!svg) return <div className="diagram-loading">{t.diagramLoading}</div>;
  return <div className="mermaid-diagram" dangerouslySetInnerHTML={{ __html: svg }} />;
}

function MarkdownReader({
  raw,
  lang,
  theme,
}: {
  raw: string;
  lang: DocumentLanguage;
  theme: Theme;
}) {
  const t = DOCUMENT_TEXT[lang];
  const parsed = useMemo(() => parseFrontmatter(raw), [raw]);
  const headings = useMemo(() => markdownHeadings(parsed.body), [parsed.body]);
  const [sourceMode, setSourceMode] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState(0);
  const [matchIndex, setMatchIndex] = useState(0);
  const articleRef = useRef<HTMLElement | null>(null);

  const textNodes = useCallback((): Text[] => {
    const root = articleRef.current;
    if (!root) return [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (parent.closest('script, style, mark, svg')) return NodeFilter.FILTER_REJECT;
        return node.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });
    const nodes: Text[] = [];
    let node = walker.nextNode();
    while (node) {
      if (node instanceof Text) nodes.push(node);
      node = walker.nextNode();
    }
    return nodes;
  }, []);

  const locateMatches = useCallback(
    (needle: string): Array<{ node: Text; start: number }> => {
      if (!needle) return [];
      const lower = needle.toLocaleLowerCase();
      const found: Array<{ node: Text; start: number }> = [];
      for (const node of textNodes()) {
        const text = (node.textContent ?? '').toLocaleLowerCase();
        let from = 0;
        while (true) {
          const at = text.indexOf(lower, from);
          if (at < 0) break;
          found.push({ node, start: at });
          from = at + lower.length;
        }
      }
      return found;
    },
    [textNodes]
  );

  useEffect(() => {
    if (sourceMode || !query) {
      setMatches(0);
      setMatchIndex(0);
      return;
    }
    const found = locateMatches(query).length;
    setMatches(found);
    setMatchIndex(0);
  }, [query, parsed.body, sourceMode, locateMatches]);

  const selectMatch = useCallback(
    (index: number) => {
      const found = locateMatches(query);
      if (found.length === 0) return;
      const target = found[((index % found.length) + found.length) % found.length];
      if (!target) return;
      const range = document.createRange();
      range.setStart(target.node, target.start);
      range.setEnd(target.node, target.start + query.length);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      const parent = target.node.parentElement;
      parent?.scrollIntoView({ block: 'center', inline: 'nearest' });
    },
    [locateMatches, query]
  );

  const step = (delta: number) => {
    if (matches === 0) return;
    const next = (matchIndex + delta + matches) % matches;
    setMatchIndex(next);
    selectMatch(next);
  };

  const components = useMemo<Components>(() => {
    const markdownComponents: Components = {
      code({ className, children }) {
        if (className?.includes('language-mermaid')) {
          return (
            <MermaidDiagram code={String(children).replace(/\n$/, '')} lang={lang} theme={theme} />
          );
        }
        return <code className={className}>{children}</code>;
      },
      pre({ children }) {
        return <div className="code-block">{children}</div>;
      },
      img({ src, alt }) {
        const resolved = typeof src === 'string' ? relativeAssetUrl(src) : null;
        if (!resolved) {
          return (
            <span className="blocked-image" role="img" aria-label={alt || t.blockedImage}>
              {alt || t.blockedImage}
            </span>
          );
        }
        return <img src={resolved} alt={alt ?? ''} loading="lazy" />;
      },
      a({ href, children }) {
        return (
          <a href={href} rel="noreferrer noopener">
            {children}
          </a>
        );
      },
    };
    return markdownComponents;
  }, [lang, theme, t.blockedImage]);

  const jumpToHeading = (id: string) => {
    setOutlineOpen(false);
    const element = document.getElementById(id);
    element?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="document-shell">
      <div className="renderer-toolbar">
        <div className="toolbar-group">
          <button type="button" aria-pressed={!sourceMode} onClick={() => setSourceMode(false)}>
            {t.rendered}
          </button>
          <button type="button" aria-pressed={sourceMode} onClick={() => setSourceMode(true)}>
            {t.source}
          </button>
        </div>
        <div className="toolbar-group">
          <button
            type="button"
            aria-expanded={outlineOpen}
            onClick={() => {
              setOutlineOpen((value) => !value);
              setSearchOpen(false);
            }}
          >
            {t.outline}
          </button>
          <button
            type="button"
            aria-expanded={searchOpen}
            onClick={() => {
              setSearchOpen((value) => !value);
              setOutlineOpen(false);
            }}
          >
            {t.search}
          </button>
        </div>
      </div>

      {outlineOpen && (
        <nav className="outline-panel" aria-label={t.outline}>
          <div className="panel-heading">
            <strong>{t.outline}</strong>
            <button type="button" onClick={() => setOutlineOpen(false)}>
              {t.close}
            </button>
          </div>
          {headings.length === 0 ? (
            <p>{t.noResults}</p>
          ) : (
            <ul>
              {headings.map((heading) => (
                <li key={heading.id} data-level={heading.level}>
                  <button type="button" onClick={() => jumpToHeading(heading.id)}>
                    {heading.text}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </nav>
      )}

      {searchOpen && (
        <div className="search-panel">
          <input
            type="search"
            value={query}
            placeholder={t.searchPlaceholder}
            aria-label={t.searchPlaceholder}
            onChange={(event) => setQuery(event.target.value)}
          />
          <span className="search-count" role="status" aria-live="polite">
            {matches > 0 ? `${t.results}${matchIndex + 1} / ${matches}` : query ? t.noResults : ''}
          </span>
          <button type="button" onClick={() => step(-1)} disabled={matches === 0}>
            {t.previous}
          </button>
          <button type="button" onClick={() => step(1)} disabled={matches === 0}>
            {t.next}
          </button>
        </div>
      )}

      {parsed.data.length > 0 && !sourceMode && (
        <aside className="frontmatter-card" aria-label={t.frontmatter}>
          <strong>{t.frontmatter}</strong>
          <dl>
            {parsed.data.map(([key, value], index) => (
              <div key={`${key}-${index}`}>
                <dt dir="ltr">{key}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </aside>
      )}

      {sourceMode ? (
        <pre className="source-view" dir="ltr">
          <code>{raw}</code>
        </pre>
      ) : (
        <article ref={articleRef} className="markdown-body" dir="auto">
          <ReactMarkdown
            remarkPlugins={[remarkGfm, remarkMath, remarkHeadingIds]}
            rehypePlugins={[
              rehypeKatex,
              [rehypeHighlight, { detect: false, plainText: ['mermaid'] }],
            ]}
            components={components}
          >
            {parsed.body}
          </ReactMarkdown>
        </article>
      )}
    </div>
  );
}

function OfficeView({
  bytes,
  mime,
  name,
  lang,
}: {
  bytes: Uint8Array;
  mime: string;
  name: string;
  lang: DocumentLanguage;
}) {
  const t = DOCUMENT_TEXT[lang];
  const [preview, setPreview] = useState<OfficePreview | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await readOfficePreview(bytes, mime, name);
        if (!cancelled) setPreview(result);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [bytes, mime, name]);

  if (failed) {
    return (
      <div className="office-state" role="alert">
        <span className="preview-badge">{t.preview}</span>
        <p>{t.officeError}</p>
      </div>
    );
  }
  if (!preview) {
    return (
      <div className="office-state">
        <span className="preview-badge">{t.preview}</span>
        <p>{t.loading}</p>
      </div>
    );
  }
  const hasContent = preview.sections.some(
    (section) => section.paragraphs.length > 0 || (section.rows?.length ?? 0) > 0
  );
  if (!hasContent) {
    return (
      <div className="office-state">
        <span className="preview-badge">{t.preview}</span>
        <p>{t.emptyOffice}</p>
      </div>
    );
  }
  return (
    <div className="office-preview">
      <header className="preview-banner">
        <span className="preview-badge">{t.preview}</span>
        <span>{preview.kind.toUpperCase()}</span>
      </header>
      {preview.truncated && (
        <p className="truncated-notice" role="status">
          {t.truncated}
        </p>
      )}
      {preview.sections.map((section, index) => (
        <section key={`${section.title}-${index}`} className="office-section">
          {section.title && <h2>{section.title}</h2>}
          {section.paragraphs.length > 0 && (
            <div className="office-paragraphs">
              {section.paragraphs.map((paragraph, line) => (
                <p key={line}>{paragraph}</p>
              ))}
            </div>
          )}
          {section.rows && section.rows.length > 0 && (
            <div className="office-table-wrap">
              <table>
                <tbody>
                  {section.rows.map((row, rowIndex) => (
                    <tr key={rowIndex}>
                      {row.map((cell, cellIndex) => (
                        <td key={cellIndex}>{cell}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

function PdfPageView({
  doc,
  pageNumber,
  lang,
}: {
  doc: import('pdfjs-dist').PDFDocumentProxy;
  pageNumber: number;
  lang: DocumentLanguage;
}) {
  const t = DOCUMENT_TEXT[lang];
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [near, setNear] = useState(false);
  const [status, setStatus] = useState<'idle' | 'rendering' | 'ready' | 'failed'>('idle');

  useEffect(() => {
    const node = wrapperRef.current;
    if (!node || near) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setNear(true);
        observer.disconnect();
      },
      { rootMargin: '700px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [near]);

  useEffect(() => {
    if (!near) return;
    let cancelled = false;
    let task: { cancel?: () => void } | null = null;
    setStatus('rendering');
    void (async () => {
      try {
        const page = await doc.getPage(pageNumber);
        if (cancelled) return;
        const node = wrapperRef.current;
        const base = page.getViewport({ scale: 1 });
        const available =
          (node?.clientWidth && node.clientWidth > 40
            ? node.clientWidth
            : window.innerWidth - 24) || 360;
        const viewport = page.getViewport({ scale: available / base.width });
        const canvas = canvasRef.current;
        if (!canvas) return;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.aspectRatio = `${viewport.width} / ${viewport.height}`;
        const renderTask = page.render({
          canvas,
          viewport,
          transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0],
        });
        task = renderTask;
        await renderTask.promise;
        if (cancelled) return;
        setStatus('ready');
      } catch {
        if (!cancelled) setStatus('failed');
      }
    })();
    return () => {
      cancelled = true;
      try {
        task?.cancel?.();
      } catch {
        // The task may already have completed.
      }
    };
  }, [doc, near, pageNumber]);

  return (
    <div ref={wrapperRef} className="pdf-page" data-pdf-page={pageNumber}>
      <canvas
        ref={canvasRef}
        aria-label={`${lang === 'ar' ? 'صفحة' : 'Page'} ${pageNumber}`}
        className={status === 'ready' ? 'pdf-canvas pdf-canvas-ready' : 'pdf-canvas'}
      />
      {status === 'rendering' || status === 'idle' ? (
        <div className="pdf-page-note" role="status">
          {t.loading}
        </div>
      ) : null}
      {status === 'failed' ? (
        <div className="pdf-page-note" role="alert">
          {t.pdfError}
        </div>
      ) : null}
    </div>
  );
}

function PdfFallbackView({ bytes, lang }: { bytes: Uint8Array; lang: DocumentLanguage }) {
  const t = DOCUMENT_TEXT[lang];
  const [doc, setDoc] = useState<import('pdfjs-dist').PDFDocumentProxy | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let task: { destroy?: () => Promise<void> } | null = null;
    void (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        if (cancelled) return;
        const worker = new URL(pdfWorkerUrl.replace(/^\/+/, ''), window.location.href).toString();
        pdfjs.GlobalWorkerOptions.workerSrc = worker;
        const standardFontDataUrl = new URL(
          'pdfjs/standard_fonts/',
          window.location.href
        ).toString();
        const loadingTask = pdfjs.getDocument({
          data: bytes.slice(),
          disableFontFace: true,
          useSystemFonts: false,
          standardFontDataUrl,
        });
        task = loadingTask;
        // Older WebViews may reject the module worker; PDF.js then falls back
        // to its in-page worker, where the polyfills above are already present.
        const loaded = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy?.();
          return;
        }
        setDoc(loaded);
        setPageCount(loaded.numPages);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      void task?.destroy?.();
    };
  }, [bytes]);

  if (failed) {
    return (
      <div className="office-state" role="alert">
        <p>{t.pdfError}</p>
      </div>
    );
  }
  if (!doc) {
    return (
      <div className="office-state" role="status">
        <p>{t.loading}</p>
      </div>
    );
  }
  return (
    <div className="pdf-fallback" aria-label={t.pdfLabel}>
      {Array.from({ length: pageCount }, (_, index) => (
        <PdfPageView key={index + 1} doc={doc} pageNumber={index + 1} lang={lang} />
      ))}
    </div>
  );
}

function App({ mode, lang, theme }: { mode: string; lang: DocumentLanguage; theme: Theme }) {
  const t = DOCUMENT_TEXT[lang];
  const [state, setState] = useState<
    | { status: 'loading' }
    | { status: 'error'; message: string }
    | { status: 'markdown'; raw: string }
    | { status: 'office'; bytes: Uint8Array; mime: string }
    | { status: 'pdf'; bytes: Uint8Array }
  >({ status: 'loading' });
  const params = new URLSearchParams(window.location.search);
  const mime = params.get('mime') ?? '';
  const extension = params.get('ext') ?? '';

  useEffect(() => {
    let cancelled = false;
    const target = new URL('../raw/document', window.location.href).toString();
    void (async () => {
      try {
        const response = await fetch(target, { credentials: 'omit', cache: 'no-store' });
        if (!response.ok) throw new Error(`document ${response.status}`);
        if (mode === 'office' || mode === 'pdf') {
          const buffer = await response.arrayBuffer();
          if (!cancelled) {
            if (mode === 'pdf') setState({ status: 'pdf', bytes: new Uint8Array(buffer) });
            else setState({ status: 'office', bytes: new Uint8Array(buffer), mime });
          }
        } else {
          const raw = await response.text();
          if (!cancelled) setState({ status: 'markdown', raw });
        }
      } catch {
        if (!cancelled) setState({ status: 'error', message: t.officeError });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mode, mime, t.officeError]);

  if (state.status === 'loading') {
    return (
      <div className="office-state" role="status">
        <p>{mode === 'markdown' ? t.loading : t.loading}</p>
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <div className="office-state" role="alert">
        <p>{state.message}</p>
      </div>
    );
  }
  if (state.status === 'pdf') {
    return <PdfFallbackView bytes={state.bytes} lang={lang} />;
  }
  if (state.status === 'office') {
    return <OfficeView bytes={state.bytes} mime={state.mime} name={extension} lang={lang} />;
  }
  return <MarkdownReader raw={state.raw} lang={lang} theme={theme} />;
}

const params = new URLSearchParams(window.location.search);
const lang: DocumentLanguage = params.get('lang') === 'en' ? 'en' : 'ar';
const theme: Theme = params.get('theme') === 'dark' ? 'dark' : 'light';
const mode = params.get('mode') ?? 'markdown';
document.documentElement.lang = lang;
document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
document.documentElement.dataset.theme = theme;
const root = document.getElementById('root');
if (root) {
  createRoot(root).render(<App mode={mode} lang={lang} theme={theme} />);
}
