import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { PresenceAvatar } from '@/frontend/ui/shared/presence-avatar';
import { LAST_SEEN_LABELS } from '@/frontend/ui/chats/last-seen-labels';

const NOW = Date.now();

describe('PresenceAvatar', () => {
  it('labels the dot with the member’s own wording when they chose one (ADR 0249)', () => {
    render(
      <PresenceAvatar
        name="سارة"
        avatarUrl={null}
        lastSeenAt={new Date(NOW - 5_000).toISOString()}
        gender="feminine"
      />
    );

    expect(screen.getByText(LAST_SEEN_LABELS.onlineNowFeminine)).toBeInTheDocument();
  });

  it('draws a labelled dot only for a freshly stamped member', () => {
    const { rerender } = render(
      <PresenceAvatar
        name="أحمد"
        avatarUrl={null}
        lastSeenAt={new Date(NOW - 5_000).toISOString()}
      />
    );

    expect(screen.getByText('متصل الآن')).toBeInTheDocument();
    expect(document.querySelector('.bg-emerald-500')).not.toBeNull();

    rerender(<PresenceAvatar name="أحمد" avatarUrl={null} lastSeenAt={null} />);
    expect(screen.queryByText('متصل الآن')).not.toBeInTheDocument();
    expect(document.querySelector('.bg-emerald-500')).toBeNull();
  });
});
