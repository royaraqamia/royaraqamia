import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const pdf = vi.hoisted(() => {
  class FakeTextLayer {
    readonly textDivs: HTMLElement[] = [];
    readonly textContentItemsStr: string[] = [];
    private readonly container: HTMLElement;
    private readonly source: unknown;

    constructor(options: {
      textContentSource: unknown;
      container: HTMLElement;
      viewport: unknown;
    }) {
      this.container = options.container;
      this.source = options.textContentSource;
    }

    async render() {
      const resolved = (await Promise.resolve(this.source)) as {
        items?: Array<{ str?: string }>;
      };
      for (const item of resolved.items ?? []) {
        if (item.str === undefined) continue;
        this.textContentItemsStr.push(item.str);
        const span = document.createElement('span');
        span.textContent = item.str;
        this.container.appendChild(span);
        this.textDivs.push(span);
      }
    }

    cancel() {}
  }

  return {
    getDocument: vi.fn(),
    GlobalWorkerOptions: { workerSrc: '' },
    TextLayer: FakeTextLayer,
  };
});

vi.mock('pdfjs-dist', () => pdf);

import { ViewerPdf } from '../pdf';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function passwordError(code: 1 | 2): Error {
  return Object.assign(new Error('password required'), { name: 'PasswordException', code });
}

interface MockPageOptions {
  width?: number;
  height?: number;
  rotate?: number;
  items?: string[];
  render?: () => Promise<void>;
}

function makePage(options: MockPageOptions = {}) {
  const { width = 600, height = 800, rotate = 0, items = ['Hello world'] } = options;
  const renderImpl = options.render ?? (() => Promise.resolve());

  const getViewport = vi.fn((params: { scale?: number; rotation?: number }) => {
    const rotation = (((params.rotation ?? rotate) % 360) + 360) % 360;
    const baseWidth = rotation % 180 === 0 ? width : height;
    const baseHeight = rotation % 180 === 0 ? height : width;
    const scale = params.scale ?? 1;
    return { width: baseWidth * scale, height: baseHeight * scale, scale, rotation };
  });

  return {
    rotate,
    getViewport,
    getTextContent: vi.fn(async () => ({ items: items.map((str) => ({ str })) })),
    streamTextContent: vi.fn(() => Promise.resolve({ items: items.map((str) => ({ str })) })),
    render: vi.fn(() => {
      let cancelled = false;
      const promise = renderImpl().then((value) => {
        if (cancelled) {
          throw Object.assign(new Error('cancelled'), { name: 'RenderingCancelledException' });
        }
        return value;
      });
      return {
        promise,
        cancel: vi.fn(() => {
          cancelled = true;
        }),
      };
    }),
  };
}

function makeDocument(pages: ReturnType<typeof makePage>[]) {
  const doc = {
    numPages: pages.length,
    getPage: vi.fn(async (pageNumber: number) => {
      const page = pages[pageNumber - 1];
      if (!page) throw new Error(`missing page ${pageNumber}`);
      return page;
    }),
    destroy: vi.fn(async () => {}),
  };
  return doc;
}

function makeTask(pages: ReturnType<typeof makePage>[] | Promise<unknown>) {
  const document = pages instanceof Promise ? pages : Promise.resolve(makeDocument(pages));
  // The viewer attaches its own handler when it awaits; this keeps a rejection
  // built before getDocument returns from being reported as unhandled.
  void document.catch(() => {});
  return {
    promise: document,
    onProgress: null as ((progress: { loaded: number; total: number }) => void) | null,
    destroy: vi.fn(async () => {}),
  };
}

function renderViewer(overrides: Partial<Parameters<typeof ViewerPdf>[0]> = {}) {
  const onError = vi.fn();
  const onCancel = vi.fn();
  const view = render(
    <ViewerPdf
      url="https://example.test/manual.pdf"
      name="manual.pdf"
      onError={onError}
      onCancel={onCancel}
      {...overrides}
    />
  );
  return { ...view, onError, onCancel };
}

beforeEach(() => {
  pdf.getDocument.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ViewerPdf', () => {
  it('renders every page and the document controls', async () => {
    const pages = [
      makePage({ items: ['Page one'] }),
      makePage({ items: ['Page two'] }),
      makePage({ items: ['Page three'] }),
    ];
    pdf.getDocument.mockReturnValue(makeTask(pages));
    renderViewer();

    const toolbar = await screen.findByRole('toolbar', { name: 'أدوات المستند' });
    expect(within(toolbar).getByRole('button', { name: 'مصغرات الصفحات' })).toBeInTheDocument();
    expect(within(toolbar).getByRole('button', { name: 'ابحث في المستند' })).toBeInTheDocument();
    expect(within(toolbar).getByRole('textbox', { name: 'رقم الصفحة' })).toHaveValue('1');
    expect(toolbar).toHaveTextContent('من 3');
    await waitFor(() => {
      expect(screen.getByRole('img', { name: 'صفحة 1' })).toBeInTheDocument();
      expect(screen.getByRole('img', { name: 'صفحة 2' })).toBeInTheDocument();
      expect(screen.getByRole('img', { name: 'صفحة 3' })).toBeInTheDocument();
    });
    expect(pdf.getDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://example.test/manual.pdf',
        disableFontFace: true,
        useSystemFonts: false,
        standardFontDataUrl: '/pdfjs/standard_fonts/',
      })
    );
    expect(pdf.getDocument.mock.calls[0]?.[0]).not.toHaveProperty('disableAutoFetch');
  });

  it('fetches large documents by range only when visible pages need bytes', async () => {
    pdf.getDocument.mockReturnValue(makeTask([makePage()]));
    renderViewer({ byteSize: 50 * 1024 * 1024 });
    await screen.findByRole('toolbar');
    expect(pdf.getDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        disableAutoFetch: true,
        disableStream: true,
      })
    );
  });

  it('jumps with the page input and the thumbnail rail', async () => {
    const pages = [makePage(), makePage(), makePage()];
    pdf.getDocument.mockReturnValue(makeTask(pages));
    renderViewer();
    const toolbar = await screen.findByRole('toolbar', { name: 'أدوات المستند' });
    const input = within(toolbar).getByRole('textbox', { name: 'رقم الصفحة' });
    const page3 = document.querySelector<HTMLElement>('[data-page="3"]')!;
    const page3Scroll = vi.spyOn(page3, 'scrollIntoView');

    fireEvent.change(input, { target: { value: '3' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(input).toHaveValue('3');
    expect(page3Scroll).toHaveBeenCalledWith(expect.objectContaining({ block: 'start' }));
    expect(within(toolbar).getByRole('button', { name: 'الصفحة التالية' })).toBeDisabled();

    fireEvent.click(within(toolbar).getByRole('button', { name: 'مصغرات الصفحات' }));
    const rail = screen.getByRole('complementary', { name: 'مصغرات الصفحات' });
    const page2Thumb = await within(rail).findByRole('button', { name: 'صفحة 2' });
    const page2 = document.querySelector<HTMLElement>('[data-page="2"]')!;
    const page2Scroll = vi.spyOn(page2, 'scrollIntoView');
    fireEvent.click(page2Thumb);

    expect(page2Scroll).toHaveBeenCalled();
    expect(input).toHaveValue('2');
    await waitFor(() =>
      expect(within(rail).getByRole('button', { name: 'صفحة 2' })).toHaveAttribute(
        'aria-current',
        'page'
      )
    );
  });

  it('changes fit presets, percentage zoom, rotation and resets the view', async () => {
    const page = makePage({ width: 600, height: 800 });
    pdf.getDocument.mockReturnValue(makeTask([page]));
    renderViewer();
    await screen.findByRole('toolbar');
    const wrapper = document.querySelector<HTMLElement>('[data-page="1"]')!;
    const zoom = screen.getByRole('combobox', { name: 'التكبير' });

    await waitFor(() => expect(wrapper.style.width).toBe('768px'));

    fireEvent.change(zoom, { target: { value: 'fit-page' } });
    await waitFor(() => expect(parseFloat(wrapper.style.width)).toBeCloseTo(426, 0));
    expect(parseFloat(wrapper.style.height)).toBeCloseTo(568, 0);

    fireEvent.change(zoom, { target: { value: '125' } });
    await waitFor(() => expect(wrapper.style.width).toBe('750px'));
    expect(wrapper.style.height).toBe('1000px');

    fireEvent.click(screen.getByRole('button', { name: 'تدوير' }));
    await waitFor(() => expect(wrapper.style.width).toBe('1000px'));
    expect(wrapper.style.height).toBe('750px');
    expect(page.getViewport).toHaveBeenCalledWith(expect.objectContaining({ rotation: 90 }));

    fireEvent.click(screen.getByRole('button', { name: 'إعادة تعيين العرض' }));
    await waitFor(() => expect(wrapper.style.width).toBe('768px'));
    expect(wrapper.style.height).toBe('1024px');
    expect(page.getViewport).toHaveBeenLastCalledWith(
      expect.objectContaining({ rotation: 0, scale: expect.any(Number) })
    );
  });

  it('searches the document, highlights every match and steps through results', async () => {
    const pages = [
      makePage({ items: ['Hello alpha'] }),
      makePage({ items: ['alpha beta'] }),
      makePage({ items: ['Gamma'] }),
    ];
    pdf.getDocument.mockReturnValue(makeTask(pages));
    renderViewer();
    const toolbar = await screen.findByRole('toolbar');
    fireEvent.click(within(toolbar).getByRole('button', { name: 'ابحث في المستند' }));
    const search = screen.getByRole('search');
    const field = within(search).getByRole('searchbox', { name: 'ابحث في المستند' });
    expect(field).toHaveFocus();

    fireEvent.change(field, { target: { value: 'alpha' } });

    await waitFor(() => expect(within(search).getByText('1 من 2')).toBeInTheDocument());
    await waitFor(() => {
      const marks = document.querySelectorAll('mark.viewer-search-hit');
      expect(marks).toHaveLength(2);
      expect(document.querySelectorAll('mark.viewer-search-hit-active')).toHaveLength(1);
    });

    fireEvent.click(within(search).getByRole('button', { name: 'النتيجة التالية' }));
    await waitFor(() => expect(within(search).getByText('2 من 2')).toBeInTheDocument());
    expect(document.querySelector('mark.viewer-search-hit-active')?.textContent).toBe('alpha');
    expect(
      document
        .querySelector<HTMLElement>('[data-page="2"]')
        ?.contains(document.querySelector('mark.viewer-search-hit-active'))
    ).toBe(true);

    fireEvent.click(within(search).getByRole('button', { name: 'النتيجة السابقة' }));
    await waitFor(() => expect(within(search).getByText('1 من 2')).toBeInTheDocument());
    expect(
      document
        .querySelector<HTMLElement>('[data-page="1"]')
        ?.contains(document.querySelector('mark.viewer-search-hit-active'))
    ).toBe(true);

    fireEvent.change(field, { target: { value: 'not-there' } });
    await waitFor(() => expect(within(search).getByText('لا توجد نتائج')).toBeInTheDocument());
    expect(document.querySelectorAll('mark.viewer-search-hit')).toHaveLength(0);

    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('search')).toBeNull();
    expect(within(toolbar).getByRole('button', { name: 'ابحث في المستند' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
  });

  it('opens search with Ctrl+F and matches folded Arabic text', async () => {
    const pages = [makePage({ items: ['طبيب أسنان'] })];
    pdf.getDocument.mockReturnValue(makeTask(pages));
    renderViewer();
    await screen.findByRole('toolbar');

    fireEvent.keyDown(window, { key: 'f', ctrlKey: true });
    const field = screen.getByRole('searchbox', { name: 'ابحث في المستند' });
    fireEvent.change(field, { target: { value: 'طبيب اسنان' } });

    await waitFor(() => expect(screen.getByText('1 من 1')).toBeInTheDocument());
    const active = document.querySelector('mark.viewer-search-hit-active');
    expect(active?.textContent).toBe('طبيب أسنان');
  });

  it('shows document load progress while the file is fetched', async () => {
    const pending = deferred<ReturnType<typeof makeDocument>>();
    const task = makeTask(pending.promise);
    pdf.getDocument.mockReturnValue(task);
    renderViewer();

    await waitFor(() => expect(task.onProgress).not.toBeNull());
    act(() => task.onProgress?.({ loaded: 5, total: 10 }));
    expect(await screen.findByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');

    const pages = [makePage()];
    act(() => pending.resolve(makeDocument(pages)));
    expect(await screen.findByRole('toolbar')).toBeInTheDocument();
  });

  it('shows a focused password prompt, retries a wrong password and opens with the right one', async () => {
    const pages = [makePage({ items: ['Secret page'] })];
    pdf.getDocument.mockImplementation((args: { password?: string }) => {
      if (!args.password) return makeTask(Promise.reject(passwordError(1)));
      if (args.password === 'secret') return makeTask(pages);
      return makeTask(Promise.reject(passwordError(2)));
    });
    renderViewer();

    expect(
      await screen.findByRole('heading', { name: 'هذا المستند محمي بكلمة مرور' })
    ).toBeInTheDocument();
    const input = screen.getByLabelText('كلمة المرور');
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute('type', 'password');

    fireEvent.click(screen.getByRole('button', { name: 'إظهار كلمة المرور' }));
    expect(input).toHaveAttribute('type', 'text');

    fireEvent.change(input, { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: 'فتح المستند' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('كلمة المرور غير صحيحة، حاول مرة أخرى');
    expect(pdf.getDocument).toHaveBeenLastCalledWith(
      expect.objectContaining({ password: 'wrong' })
    );
    const retryInput = screen.getByLabelText('كلمة المرور');
    expect(retryInput).toHaveValue('');

    fireEvent.change(retryInput, { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'فتح المستند' }));

    expect(await screen.findByRole('img', { name: 'صفحة 1' })).toBeInTheDocument();
    expect(pdf.getDocument).toHaveBeenLastCalledWith(
      expect.objectContaining({ password: 'secret' })
    );
  });

  it('lets the member cancel out of a protected document', async () => {
    pdf.getDocument.mockReturnValue(makeTask(Promise.reject(passwordError(1))));
    const { onCancel } = renderViewer();

    await screen.findByRole('heading', { name: 'هذا المستند محمي بكلمة مرور' });
    fireEvent.click(screen.getByRole('button', { name: 'إلغاء' }));

    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('retries a failed page without reloading the document or disturbing other pages', async () => {
    const page2Render = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('decode failed'))
      .mockResolvedValue(undefined);
    const pages = [makePage({ items: ['One'] }), makePage({ render: page2Render }), makePage()];
    pdf.getDocument.mockReturnValue(makeTask(pages));
    renderViewer();

    const retry = await screen.findByRole('button', { name: 'إعادة عرض الصفحة 2' });
    expect(screen.getByText('تعذّر عرض هذه الصفحة')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'صفحة 1' })).toBeInTheDocument();
    expect(pdf.getDocument).toHaveBeenCalledTimes(1);

    fireEvent.click(retry);

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'إعادة عرض الصفحة 2' })).toBeNull()
    );
    expect(page2Render).toHaveBeenCalledTimes(2);
    expect(pdf.getDocument).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('img', { name: 'صفحة 1' })).toBeInTheDocument();
  });

  it('shows a per-page loading indicator while a page renders', async () => {
    const page2Render = deferred<void>();
    const pages = [makePage({ items: ['One'] }), makePage({ render: () => page2Render.promise })];
    pdf.getDocument.mockReturnValue(makeTask(pages));
    renderViewer();

    expect(await screen.findByRole('status', { name: 'جاري عرض الصفحة 2' })).toBeInTheDocument();

    await act(async () => {
      page2Render.resolve();
    });

    await waitFor(() =>
      expect(screen.queryByRole('status', { name: 'جاري عرض الصفحة 2' })).toBeNull()
    );
    expect(screen.getByRole('img', { name: 'صفحة 2' })).toBeInTheDocument();
  });

  it('starts on client-drawn vector pages and keeps server pictures one tap away', async () => {
    const pages = [makePage({ items: ['One'] }), makePage({ items: ['Two'] })];
    pdf.getDocument.mockReturnValue(makeTask(pages));
    renderViewer({
      resolvePreviewUrl: (page, rotation = 0) => `/api/preview?page=${page}&rotation=${rotation}`,
    });
    const toolbar = await screen.findByRole('toolbar', { name: 'أدوات المستند' });

    await waitFor(() => {
      expect(screen.getByRole('img', { name: 'صفحة 1' }).tagName).toBe('CANVAS');
      expect(screen.getByRole('img', { name: 'صفحة 2' }).tagName).toBe('CANVAS');
    });
    const toggle = within(toolbar).getByRole('button', { name: 'عرض الصفحات كصور' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(within(toolbar).getByRole('button', { name: 'ابحث في المستند' })).toBeEnabled();

    fireEvent.click(toggle);
    await waitFor(() => {
      expect(screen.getByRole('img', { name: 'صفحة 1' })).toHaveAttribute(
        'src',
        '/api/preview?page=1&rotation=0'
      );
      expect(screen.getByRole('img', { name: 'صفحة 2' })).toHaveAttribute(
        'src',
        '/api/preview?page=2&rotation=0'
      );
    });
    expect(within(toolbar).getByRole('button', { name: 'عرض المستند' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    fireEvent.click(within(toolbar).getByRole('button', { name: 'عرض المستند' }));
    await waitFor(() => expect(screen.getByRole('img', { name: 'صفحة 1' }).tagName).toBe('CANVAS'));
  });

  it('rotates picture pages through their preview URLs', async () => {
    pdf.getDocument.mockReturnValue(makeTask([makePage({ items: ['One'] })]));
    renderViewer({
      resolvePreviewUrl: (page, rotation = 0) => `/api/preview?page=${page}&rotation=${rotation}`,
    });

    const toolbar = await screen.findByRole('toolbar', { name: 'أدوات المستند' });
    fireEvent.click(within(toolbar).getByRole('button', { name: 'عرض الصفحات كصور' }));
    await waitFor(() => expect(screen.getByRole('img', { name: 'صفحة 1' }).tagName).toBe('IMG'));
    expect(screen.getByRole('img', { name: 'صفحة 1' })).toHaveAttribute(
      'src',
      '/api/preview?page=1&rotation=0'
    );

    fireEvent.click(screen.getByRole('button', { name: 'تدوير' }));
    await waitFor(() =>
      expect(screen.getByRole('img', { name: 'صفحة 1' })).toHaveAttribute(
        'src',
        '/api/preview?page=1&rotation=90'
      )
    );
  });

  it('falls back to a page picture when PDF.js fails to render that page', async () => {
    const pages = [
      makePage({ items: ['One'] }),
      makePage({ render: () => Promise.reject(new Error('decode failed')) }),
    ];
    pdf.getDocument.mockReturnValue(makeTask(pages));
    renderViewer({ resolvePreviewUrl: (page) => `/api/preview?page=${page}` });
    await screen.findByRole('toolbar', { name: 'أدوات المستند' });

    await waitFor(() =>
      expect(screen.getByRole('img', { name: 'صفحة 2' })).toHaveAttribute(
        'src',
        '/api/preview?page=2'
      )
    );
    expect(screen.getByRole('img', { name: 'صفحة 2' }).tagName).toBe('IMG');
    expect(screen.queryByText('تعذّر عرض هذه الصفحة')).toBeNull();
  });

  it('searches and highlights through the text layer over picture pages', async () => {
    pdf.getDocument.mockReturnValue(
      makeTask([makePage({ items: ['alpha beta'] }), makePage({ items: ['alpha gamma'] })])
    );
    renderViewer({ resolvePreviewUrl: (page) => `/api/preview?page=${page}` });
    const toolbar = await screen.findByRole('toolbar', { name: 'أدوات المستند' });
    fireEvent.click(within(toolbar).getByRole('button', { name: 'عرض الصفحات كصور' }));
    await waitFor(() => expect(screen.getByRole('img', { name: 'صفحة 1' }).tagName).toBe('IMG'));
    fireEvent.click(within(toolbar).getByRole('button', { name: 'ابحث في المستند' }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'ابحث في المستند' }), {
      target: { value: 'alpha' },
    });

    await waitFor(() => expect(screen.getByText('1 من 2')).toBeInTheDocument());
    expect(document.querySelectorAll('mark.viewer-search-hit')).toHaveLength(2);
  });
});
