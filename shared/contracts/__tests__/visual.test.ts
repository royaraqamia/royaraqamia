import { describe, expect, it } from 'vitest';

import {
  VISUAL_ANIMATION_MAX_FRAMES,
  VisualRenderSpecSchema,
  VisualSpecSchema,
  visualAnimationFrames,
  visualIntrinsicSize,
} from '@/shared/contracts/visual';

const svg = '<svg viewBox="0 0 10 10"><rect id="box" width="10" height="10"></rect></svg>';

function spec(animation: unknown) {
  return { svg, animation };
}

describe('visual motion contract (ADR-0215 amendment)', () => {
  it('keeps a still drawing unchanged without animation', () => {
    expect(VisualSpecSchema.safeParse({ svg }).success).toBe(true);
    // Motion is a render spec, never the generated client contract.
    expect(
      VisualSpecSchema.safeParse(
        spec({
          durationMs: 1_000,
          fps: 8,
          tracks: [{ id: 'box', keyframes: [{ at: 0 }, { at: 1 }] }],
        })
      ).success
    ).toBe(false);
  });

  it('accepts a bounded animation', () => {
    const parsed = VisualRenderSpecSchema.safeParse(
      spec({
        durationMs: 1_000,
        fps: 12,
        tracks: [
          {
            id: 'box',
            keyframes: [
              { at: 0, x: 0, opacity: 1 },
              { at: 1, x: 100, opacity: 0 },
            ],
          },
        ],
      })
    );
    expect(parsed.success).toBe(true);
  });

  it('caps the frame budget at 72', () => {
    const track = { id: 'box', keyframes: [{ at: 0 }, { at: 1 }] };
    const atCeiling = VisualRenderSpecSchema.safeParse(
      spec({ durationMs: 6_000, fps: 12, tracks: [track] })
    );
    expect(atCeiling.success).toBe(true);
    const tooLong = VisualRenderSpecSchema.safeParse(
      spec({ durationMs: 6_001, fps: 12, tracks: [track] })
    );
    expect(tooLong.success).toBe(false);
    expect(visualAnimationFrames(60_000, 12)).toBe(VISUAL_ANIMATION_MAX_FRAMES);
  });

  it('refuses an element id that is not a plain identifier', () => {
    const parsed = VisualRenderSpecSchema.safeParse(
      spec({
        durationMs: 1_000,
        fps: 8,
        tracks: [{ id: 'bad id"', keyframes: [{ at: 0 }, { at: 1 }] }],
      })
    );
    expect(parsed.success).toBe(false);
  });

  it('refuses a track with fewer than two keyframes', () => {
    const parsed = VisualRenderSpecSchema.safeParse(
      spec({
        durationMs: 1_000,
        fps: 8,
        tracks: [{ id: 'box', keyframes: [{ at: 0 }] }],
      })
    );
    expect(parsed.success).toBe(false);
  });

  it('refuses an unknown motion property', () => {
    const parsed = VisualRenderSpecSchema.safeParse(
      spec({
        durationMs: 1_000,
        fps: 8,
        tracks: [{ id: 'box', keyframes: [{ at: 0, jump: 3 }, { at: 1 }] }],
      })
    );
    expect(parsed.success).toBe(false);
  });
});

describe('visual intrinsic size (#2324)', () => {
  it('reads the box a drawing declares in pixels', () => {
    expect(visualIntrinsicSize('<svg width="320" height="180" viewBox="0 0 16 9"></svg>')).toEqual({
      width: 320,
      height: 180,
    });
    expect(visualIntrinsicSize('<svg width="320px" height="180px"></svg>')).toEqual({
      width: 320,
      height: 180,
    });
  });

  it('falls back to the viewBox when it declares no width or height', () => {
    expect(visualIntrinsicSize('<svg viewBox="0 0 200 120"></svg>')).toEqual({
      width: 200,
      height: 120,
    });
  });

  it('refuses a unit, a zero side or no box at all', () => {
    expect(visualIntrinsicSize('<svg width="100%" height="50%"></svg>')).toBeNull();
    expect(visualIntrinsicSize('<svg viewBox="0 0 0 120"></svg>')).toBeNull();
    expect(visualIntrinsicSize('<svg><rect width="10" height="10"></rect></svg>')).toBeNull();
    expect(visualIntrinsicSize('not an svg')).toBeNull();
  });

  it('scales a box larger than the page can reserve without changing its ratio', () => {
    expect(visualIntrinsicSize('<svg viewBox="0 0 900000 450000"></svg>')).toEqual({
      width: 100_000,
      height: 50_000,
    });
  });
});
