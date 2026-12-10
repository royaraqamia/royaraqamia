import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { AssistantMark } from '@/frontend/ui/chats/assistant-mark';

describe('AssistantMark', () => {
  it('draws the mark alone unless a surface asks for the presence dot', () => {
    const { container } = render(<AssistantMark />);

    expect(container.querySelector('.bg-emerald-500')).toBeNull();
    expect(screen.queryByText('متَّصلة الآن')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('carries the one dot and its words when it stands in for the assistant (ADR 0262)', () => {
    const { container } = render(<AssistantMark online onlineLabel="متَّصلة الآن" />);

    expect(container.querySelector('.bg-emerald-500')).not.toBeNull();
    expect(screen.getByText('متَّصلة الآن')).toBeInTheDocument();
  });
});
