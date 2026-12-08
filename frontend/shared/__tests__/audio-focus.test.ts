import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  audioFocusOwner,
  claimAudioFocus,
  onAudioFocusLost,
  releaseAudioFocus,
  resetAudioFocus,
} from '@/frontend/shared/audio-focus';

afterEach(() => {
  resetAudioFocus();
});

describe('audio focus', () => {
  it('pauses the previous owner when someone else claims the sound', () => {
    const pauseRecitation = vi.fn();
    const pauseChat = vi.fn();
    onAudioFocusLost('recitation', pauseRecitation);
    onAudioFocusLost('chat', pauseChat);

    claimAudioFocus('recitation');
    expect(pauseRecitation).not.toHaveBeenCalled();

    claimAudioFocus('chat');
    expect(pauseRecitation).toHaveBeenCalledTimes(1);
    expect(pauseChat).not.toHaveBeenCalled();
    expect(audioFocusOwner()).toBe('chat');

    claimAudioFocus('recitation');
    expect(pauseChat).toHaveBeenCalledTimes(1);
  });

  it('does not pause the owner that is claiming again', () => {
    const pause = vi.fn();
    onAudioFocusLost('chat', pause);
    claimAudioFocus('chat');
    claimAudioFocus('chat');
    expect(pause).not.toHaveBeenCalled();
  });

  it('releases without pausing anybody', () => {
    const pause = vi.fn();
    onAudioFocusLost('chat', pause);
    claimAudioFocus('chat');
    releaseAudioFocus('chat');

    expect(pause).not.toHaveBeenCalled();
    expect(audioFocusOwner()).toBeNull();
  });

  it('stops listening once the returned function is called', () => {
    const pause = vi.fn();
    const off = onAudioFocusLost('chat', pause);
    off();

    claimAudioFocus('recitation');
    expect(pause).not.toHaveBeenCalled();
  });
});
