/**
 * The voice gesture's arithmetic, kept out of the composer so the rule can be
 * tested without a rendered row.
 *
 * Cancel is always *inward*: away from the microphone, toward the open side of
 * the row. The direction is a property of where the control sits on the screen,
 * not of the document's `dir`, so the mirrored shell, the desktop column and the
 * floating assistant panel all get the gesture the layout actually affords — and
 * the half it points into is at least half the viewport wide, so the threshold
 * is always reachable by a thumb.
 */

/** How far the press travels inward before the release counts as a cancel. */
export const VOICE_CANCEL_DISTANCE_PX = 64;
/** How far the bar follows the finger before it stops moving, so the row stays put. */
export const VOICE_MAX_DRAG_PX = 72;
/** How far up a held press must travel to lock the recording hands-free. */
export const VOICE_LOCK_DISTANCE_PX = 56;

/** +1 when the open side is rightward, -1 when it is leftward. */
export type InwardSign = 1 | -1;

export interface VoiceDrag {
  intent: 'lock' | 'cancel' | 'none';
  /** The bar's physical translateX, so it follows the finger it is told about. */
  offset: number;
}

/** Resolve one pointer move against the gesture's rules. */
export function voiceDrag(dx: number, dy: number, inward: InwardSign): VoiceDrag {
  // Up locks first: a diagonal drag that is mostly upward is a lock, not a
  // cancel, which is the gesture WhatsApp and Telegram teach.
  if (dy < -VOICE_LOCK_DISTANCE_PX && Math.abs(dy) > Math.abs(dx)) {
    return { intent: 'lock', offset: 0 };
  }

  // Cancel is horizontal and inward. An outward drag is nothing: the release
  // still sends, exactly as it does without a drag, so the gesture never asks
  // for travel the screen cannot give (the mic sits at an edge).
  const toward = dx * inward;
  const cancel = toward > VOICE_CANCEL_DISTANCE_PX && Math.abs(dx) > Math.abs(dy);
  const reach = Math.max(0, Math.min(VOICE_MAX_DRAG_PX, toward));
  return {
    intent: cancel ? 'cancel' : 'none',
    // `inward * 0` is `-0`, which a reader would have to know is still zero.
    offset: reach === 0 ? 0 : inward * reach,
  };
}
