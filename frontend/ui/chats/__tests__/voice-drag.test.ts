import { describe, expect, it } from 'vitest';

import {
  VOICE_CANCEL_DISTANCE_PX,
  VOICE_MAX_DRAG_PX,
  voiceDrag,
} from '@/frontend/ui/chats/voice-drag';

/**
 * The rule the phone proved: the gesture has to be measured toward the open
 * side, because the microphone sits at an edge and the screen gives no room
 * outward.
 */
describe('voiceDrag', () => {
  it('cancels inward when the open side is rightward', () => {
    expect(voiceDrag(80, 0, 1)).toEqual({ intent: 'cancel', offset: VOICE_MAX_DRAG_PX });
  });

  it('cancels inward when the open side is leftward', () => {
    expect(voiceDrag(-80, 0, -1)).toEqual({ intent: 'cancel', offset: -VOICE_MAX_DRAG_PX });
  });

  it('treats an outward drag as nothing', () => {
    expect(voiceDrag(-120, 0, 1)).toEqual({ intent: 'none', offset: 0 });
    expect(voiceDrag(120, 0, -1)).toEqual({ intent: 'none', offset: 0 });
  });

  it('does not cancel before the threshold', () => {
    expect(voiceDrag(VOICE_CANCEL_DISTANCE_PX, 0, 1)).toEqual({
      intent: 'none',
      offset: VOICE_CANCEL_DISTANCE_PX,
    });
  });

  it('cancels the first pixel past the threshold', () => {
    expect(voiceDrag(VOICE_CANCEL_DISTANCE_PX + 1, 0, 1).intent).toBe('cancel');
  });

  it('lets the bar follow the finger before the threshold', () => {
    expect(voiceDrag(30, 0, 1).offset).toBe(30);
    expect(voiceDrag(-30, 0, -1).offset).toBe(-30);
  });

  it('locks on a mostly upward drag', () => {
    expect(voiceDrag(10, -120, 1)).toEqual({ intent: 'lock', offset: 0 });
  });

  it('keeps a mostly horizontal inward drag a cancel, not a lock', () => {
    expect(voiceDrag(100, -80, 1).intent).toBe('cancel');
  });
});
