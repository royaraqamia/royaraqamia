import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import { AudioScrubber } from '@/frontend/ui/chat-audio/audio-scrubber';

function attachGeometry(width = 180): HTMLElement {
  const slider = screen.getByRole('slider');
  vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    bottom: 20,
    left: 0,
    right: width,
    width,
    height: 20,
    toJSON: () => ({}),
  });
  return slider;
}

describe('AudioScrubber', () => {
  it('seeks continuously while the pointer drags, with no touch scrolling', () => {
    const onSeek = vi.fn();
    render(
      <AudioScrubber
        peaks={[0.2, 1, 0.5]}
        positionMs={0}
        durationMs={18_000}
        onSeek={onSeek}
        label="رسالة صوتيَّة"
      />
    );

    const slider = attachGeometry();
    expect(slider).toHaveClass('touch-none');
    expect(slider).toHaveClass('overflow-hidden');
    const bars = slider.querySelectorAll('span');
    expect(bars.length).toBeGreaterThan(0);
    for (const bar of bars) {
      expect(bar).toHaveClass('min-w-0');
      expect(bar).toHaveClass('shrink');
    }
    expect(screen.getByText('0:00 / 0:18')).toBeInTheDocument();

    fireEvent.pointerDown(slider, { clientX: 90, pointerId: 1, button: 0 });
    expect(onSeek).toHaveBeenLastCalledWith(9_000);

    fireEvent.pointerMove(slider, { clientX: 180, pointerId: 1 });
    expect(onSeek).toHaveBeenLastCalledWith(18_000);

    fireEvent.pointerUp(slider, { clientX: 180, pointerId: 1 });
    expect(onSeek).toHaveBeenLastCalledWith(18_000);
  });

  it('resamples by averaging bars instead of duplicating source indices', () => {
    render(
      <AudioScrubber
        peaks={[0, 1, 1, 0]}
        positionMs={0}
        durationMs={18_000}
        onSeek={() => {}}
        label="رسالة صوتيَّة"
        bars={2}
        showTime={false}
      />
    );

    const slider = screen.getByRole('slider');
    expect(slider).toHaveClass('items-center');
    expect(slider).toHaveClass('grid');
    const bars = Array.from(slider.querySelectorAll('span'));
    expect(bars.map((bar) => bar.style.height)).toEqual(['50%', '50%']);
    expect(slider.style.gridTemplateColumns).toMatch(/^repeat\(2, minmax\(0(px)?, 1fr\)\)$/);
  });

  it('keeps the time label on the dragged position even before playback catches up', () => {
    render(
      <AudioScrubber
        peaks={[]}
        positionMs={0}
        durationMs={18_000}
        onSeek={() => {}}
        label="رسالة صوتيَّة"
      />
    );

    const slider = attachGeometry();
    fireEvent.pointerDown(slider, { clientX: 90, pointerId: 1 });
    expect(slider).toHaveAttribute('aria-valuetext', '0:09 / 0:18');
    expect(screen.getByText('0:09 / 0:18')).toBeInTheDocument();
  });

  it('keeps quiet peaks readable instead of drawing 2px dots', () => {
    render(
      <AudioScrubber
        peaks={[0, 0.1]}
        positionMs={0}
        durationMs={18_000}
        onSeek={() => {}}
        label="رسالة صوتيَّة"
        bars={2}
        showTime={false}
      />
    );
    const slider = screen.getByRole('slider');
    const bars = Array.from(slider.querySelectorAll('span'), (bar) => bar.style.height);
    expect(bars).toEqual(['16%', '100%']);
  });

  it('moves by five seconds from the keyboard and one with Shift', () => {
    const onSeek = vi.fn();
    render(
      <AudioScrubber
        peaks={[]}
        positionMs={4_000}
        durationMs={18_000}
        onSeek={onSeek}
        label="رسالة صوتيَّة"
      />
    );

    const slider = screen.getByRole('slider');
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(onSeek).toHaveBeenLastCalledWith(9_000);
    fireEvent.keyDown(slider, { key: 'ArrowLeft', shiftKey: true });
    expect(onSeek).toHaveBeenLastCalledWith(3_000);
  });

  it('shows the shape but does not seek while another clip is playing', () => {
    const onSeek = vi.fn();
    render(
      <AudioScrubber
        peaks={[1, 0.4]}
        positionMs={0}
        durationMs={18_000}
        onSeek={onSeek}
        label="رسالة صوتيَّة"
        disabled
      />
    );

    const slider = attachGeometry();
    fireEvent.pointerDown(slider, { clientX: 90, pointerId: 1 });
    fireEvent.pointerMove(slider, { clientX: 180, pointerId: 1 });

    expect(onSeek).not.toHaveBeenCalled();
    expect(slider).toHaveAttribute('aria-disabled', 'true');
  });
});
