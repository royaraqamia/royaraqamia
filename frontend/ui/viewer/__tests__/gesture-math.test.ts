import { describe, expect, it } from 'vitest';

import {
  clamp,
  clampTranslation,
  distance,
  midpoint,
  pinchTo,
  rubber,
  rubberScale,
  translationBounds,
  zoomAround,
} from '../gesture-math';

describe('translationBounds', () => {
  it('leaves a fitted picture no room at 1x', () => {
    expect(translationBounds(1, { width: 300, height: 200 }, { width: 300, height: 400 })).toEqual({
      x: 0,
      y: 0,
    });
  });

  it('gives the picture the half of its overflow it can travel', () => {
    expect(translationBounds(2, { width: 300, height: 200 }, { width: 300, height: 400 })).toEqual({
      x: 150,
      y: 0,
    });
    expect(translationBounds(3, { width: 200, height: 200 }, { width: 300, height: 400 })).toEqual({
      x: 150,
      y: 100,
    });
  });
});

describe('clampTranslation', () => {
  it('keeps a translated picture over the stage', () => {
    expect(clampTranslation({ scale: 2, x: 400, y: -400 }, { x: 150, y: 50 })).toEqual({
      scale: 2,
      x: 150,
      y: -50,
    });
    expect(clampTranslation({ scale: 1, x: 30, y: -30 }, { x: 0, y: 0 })).toEqual({
      scale: 1,
      x: 0,
      y: 0,
    });
  });
});

describe('zoomAround', () => {
  it('keeps the pixel under a pointer fixed', () => {
    const start = { scale: 1, x: 0, y: 0 };
    const point = { x: 100, y: 50 };
    const next = zoomAround(start, point, 2);

    expect(next).toEqual({ scale: 2, x: -100, y: -50 });
    // The content point under the pointer before the zoom is still under it.
    const before = { x: (point.x - start.x) / start.scale, y: (point.y - start.y) / start.scale };
    expect(before.x * next.scale + next.x).toBeCloseTo(point.x);
    expect(before.y * next.scale + next.y).toBeCloseTo(point.y);
  });
});

describe('pinchTo', () => {
  it('carries the midpoint, so the picture is dragged and scaled together', () => {
    const start = { scale: 2, x: -100, y: 0 };
    const origin = { x: 0, y: 0 };
    const next = pinchTo(origin, start, { x: 20, y: 0 }, 3);

    expect(next).toEqual({ scale: 3, x: -130, y: 0 });
  });
});

describe('rubber', () => {
  it('damps a pull past the limit and leaves the inside alone', () => {
    expect(rubber(50, 100)).toBe(50);
    expect(rubber(200, 100)).toBeCloseTo(135);
    expect(rubber(-200, 100)).toBeCloseTo(-135);
  });

  it('damps a pinch past the scale range', () => {
    expect(rubberScale(3)).toBe(3);
    expect(rubberScale(6)).toBeCloseTo(5.25);
    expect(rubberScale(0)).toBeCloseTo(0.75);
    expect(rubberScale(-10)).toBe(0.4);
  });
});

describe('helpers', () => {
  it('measures the distance and the midpoint of a pinch', () => {
    expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
    expect(midpoint({ x: 10, y: 0 }, { x: 30, y: 20 })).toEqual({ x: 20, y: 10 });
  });

  it('clamps a value into a range', () => {
    expect(clamp(5, 1, 3)).toBe(3);
    expect(clamp(-5, 1, 3)).toBe(1);
    expect(clamp(2, 1, 3)).toBe(2);
  });
});
