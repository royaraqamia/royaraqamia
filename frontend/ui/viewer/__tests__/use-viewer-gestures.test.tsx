import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useViewerGestures } from '../use-viewer-gestures';

interface Handlers {
  onNext: () => void;
  onPrevious: () => void;
  onDismiss: () => void;
}

function Harness({ itemKey = 'one', handlers }: { itemKey?: string; handlers: Handlers }) {
  const { stageRef, imageRef, isZoomed, zoomIn, zoomOut, resetZoom } = useViewerGestures({
    itemKey,
    ...handlers,
  });
  return (
    <div>
      <div ref={stageRef} data-testid="stage">
        <img ref={imageRef} data-testid="image" alt="photo" />
      </div>
      <button type="button" onClick={zoomIn}>
        in
      </button>
      <button type="button" onClick={zoomOut}>
        out
      </button>
      <button type="button" onClick={resetZoom}>
        reset
      </button>
      <span data-testid="zoomed">{String(isZoomed)}</span>
    </div>
  );
}

function setup(itemKey?: string) {
  const handlers = {
    onNext: vi.fn(),
    onPrevious: vi.fn(),
    onDismiss: vi.fn(),
  } satisfies Handlers;
  const view = render(<Harness itemKey={itemKey} handlers={handlers} />);
  const stage = screen.getByTestId('stage');
  const image = screen.getByTestId('image') as HTMLImageElement;

  // jsdom lays nothing out; the hook's bounds are only interesting against a
  // real fitted box, so every test gives the stage and the picture one.
  Object.defineProperty(stage, 'clientWidth', { configurable: true, value: 300 });
  Object.defineProperty(stage, 'clientHeight', { configurable: true, value: 400 });
  Object.defineProperty(image, 'offsetWidth', { configurable: true, value: 300 });
  Object.defineProperty(image, 'offsetHeight', { configurable: true, value: 200 });
  Object.defineProperty(stage, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      left: 0,
      top: 0,
      width: 300,
      height: 400,
      right: 300,
      bottom: 400,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }),
  });

  return { ...view, stage, image, handlers };
}

const touch = (clientX: number, clientY: number) => ({ clientX, clientY });

function scaleOf(image: HTMLImageElement): number {
  return Number(/scale\(([\d.]+)\)/.exec(image.style.transform)?.[1] ?? '1');
}

function translateX(image: HTMLImageElement): number {
  return Number(/translate3d\((-?[\d.]+)px/.exec(image.style.transform)?.[1] ?? '0');
}

const tap = (stage: HTMLElement, x: number, y: number) => {
  fireEvent.touchStart(stage, { touches: [touch(x, y)] });
  fireEvent.touchEnd(stage, { touches: [], changedTouches: [touch(x, y)] });
};

/**
 * A spring is driven by the wall clock, and the full coverage run starves the
 * animation frame past Testing Library's one-second default. The bound is the
 * wait, not the tolerance: the value still has to settle to the same number.
 */
const SPRING_TIMEOUT_MS = 5_000;

/**
 * Two taps `gap` apart on a clock the test controls. A real `setTimeout(60)`
 * can stretch past the hook's 300 ms double-tap window on a loaded runner,
 * which turns the second tap into a fresh single tap.
 */
function doubleTap(stage: HTMLElement, x: number, y: number, at: number) {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(at);
  try {
    tap(stage, x, y);
    clock.mockReturnValue(at + 60);
    tap(stage, x, y);
  } finally {
    clock.mockRestore();
  }
}

describe('useViewerGestures', () => {
  it('pinches from 1x, which the old gate refused', () => {
    const { stage, image } = setup();

    fireEvent.touchStart(stage, { touches: [touch(150, 200), touch(250, 200)] });
    fireEvent.touchMove(stage, { touches: [touch(100, 200), touch(300, 200)] });

    expect(scaleOf(image)).toBeCloseTo(2, 2);
  });

  it('keeps the content under the moving midpoint, not the stage centre', () => {
    const { stage, image } = setup();

    fireEvent.touchStart(stage, { touches: [touch(100, 200), touch(200, 200)] });
    fireEvent.touchMove(stage, { touches: [touch(150, 200), touch(350, 200)] });

    // The midpoint travelled 100px right while the span doubled, so the pixel
    // under the fingers rides along instead of the picture growing in place.
    expect(scaleOf(image)).toBeCloseTo(2, 2);
    expect(translateX(image)).toBeCloseTo(100, 1);
  });

  it('springs a pinch past 5x back into range on release', async () => {
    const { stage, image } = setup();

    fireEvent.touchStart(stage, { touches: [touch(150, 200), touch(250, 200)] });
    fireEvent.touchMove(stage, { touches: [touch(-100, 200), touch(500, 200)] });
    expect(scaleOf(image)).toBeGreaterThan(5);
    fireEvent.touchEnd(stage, { touches: [], changedTouches: [touch(500, 200)] });

    await waitFor(() => expect(scaleOf(image)).toBeCloseTo(5, 1), {
      timeout: SPRING_TIMEOUT_MS,
    });
  });

  it('double-taps to the tapped point and back', async () => {
    const { stage, image } = setup();

    doubleTap(stage, 225, 200, 1_000);

    await waitFor(() => expect(scaleOf(image)).toBeCloseTo(2.5, 1), {
      timeout: SPRING_TIMEOUT_MS,
    });
    expect(translateX(image)).toBeLessThan(0);

    // The second pair waits for the first zoom to settle, not for a fixed
    // number of milliseconds the loaded runner may not honour.
    doubleTap(stage, 225, 200, 2_000);
    await waitFor(() => expect(scaleOf(image)).toBeCloseTo(1, 1), {
      timeout: SPRING_TIMEOUT_MS,
    });
  });

  it('still pages on a horizontal swipe at 1x, even with no move event', () => {
    const { stage, handlers } = setup();

    fireEvent.touchStart(stage, { touches: [touch(100, 200)] });
    fireEvent.touchEnd(stage, { touches: [], changedTouches: [touch(20, 200)] });

    expect(handlers.onNext).toHaveBeenCalledTimes(1);
    expect(handlers.onPrevious).not.toHaveBeenCalled();
  });

  it('pages right-to-left: swipe left goes next and swipe right goes previous', () => {
    const first = setup();
    fireEvent.touchStart(first.stage, { touches: [touch(200, 200)] });
    fireEvent.touchEnd(first.stage, { touches: [], changedTouches: [touch(100, 200)] });
    expect(first.handlers.onNext).toHaveBeenCalledTimes(1);
    expect(first.handlers.onPrevious).not.toHaveBeenCalled();
    first.unmount();

    const second = setup();
    fireEvent.touchStart(second.stage, { touches: [touch(100, 200)] });
    fireEvent.touchEnd(second.stage, { touches: [], changedTouches: [touch(200, 200)] });
    expect(second.handlers.onPrevious).toHaveBeenCalledTimes(1);
    expect(second.handlers.onNext).not.toHaveBeenCalled();
  });

  it('settles a double-tap zoom immediately when reduced motion is requested', async () => {
    const matchMedia = vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: true,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    } as MediaQueryList);
    const { stage, image } = setup();

    try {
      doubleTap(stage, 225, 200, 1_000);
      expect(scaleOf(image)).toBeCloseTo(2.5, 1);
    } finally {
      matchMedia.mockRestore();
    }
  });

  it('does not page while the picture is zoomed and being dragged', async () => {
    const { stage, image, handlers } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'in' }));
    await waitFor(() => expect(scaleOf(image)).toBeGreaterThan(1), {
      timeout: SPRING_TIMEOUT_MS,
    });

    fireEvent.touchStart(stage, { touches: [touch(250, 200)] });
    fireEvent.touchMove(stage, { touches: [touch(150, 200)] });
    fireEvent.touchEnd(stage, { touches: [], changedTouches: [touch(150, 200)] });

    expect(translateX(image)).toBeLessThan(0);
    expect(handlers.onNext).not.toHaveBeenCalled();
  });

  it('fades the picture down and dismisses past the threshold', () => {
    const { stage, image, handlers } = setup();

    fireEvent.touchStart(stage, { touches: [touch(150, 200)] });
    fireEvent.touchMove(stage, { touches: [touch(150, 380)] });
    expect(Number(image.style.opacity)).toBeLessThan(1);
    expect(image.style.opacity).not.toBe('');

    fireEvent.touchEnd(stage, { touches: [], changedTouches: [touch(150, 380)] });
    expect(handlers.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('springs a short pull back instead of dismissing', async () => {
    const { stage, image, handlers } = setup();

    fireEvent.touchStart(stage, { touches: [touch(150, 200)] });
    fireEvent.touchMove(stage, { touches: [touch(150, 220)] });
    fireEvent.touchEnd(stage, { touches: [], changedTouches: [touch(150, 220)] });

    expect(handlers.onDismiss).not.toHaveBeenCalled();
    await waitFor(
      () => {
        expect(scaleOf(image)).toBeCloseTo(1, 1);
        expect(image.style.opacity).toBe('');
      },
      { timeout: SPRING_TIMEOUT_MS }
    );
  });

  it('zooms a trackpad pinch under the pointer', () => {
    const { stage, image } = setup();

    fireEvent.wheel(stage, { deltaY: -100, ctrlKey: true, clientX: 225, clientY: 200 });

    expect(scaleOf(image)).toBeGreaterThan(1.4);
  });

  it('starts a new attachment at 1x', async () => {
    const { stage, image, rerender } = setup();

    doubleTap(stage, 225, 200, 1_000);
    await waitFor(() => expect(scaleOf(image)).toBeGreaterThan(1), {
      timeout: SPRING_TIMEOUT_MS,
    });

    rerender(
      <Harness
        itemKey="two"
        handlers={{ onNext: vi.fn(), onPrevious: vi.fn(), onDismiss: vi.fn() }}
      />
    );

    expect(image.style.transform).toBe('');
    expect(screen.getByTestId('zoomed')).toHaveTextContent('false');
  });
});
