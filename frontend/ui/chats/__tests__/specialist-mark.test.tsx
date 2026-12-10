import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { SpecialistMark } from '@/frontend/ui/chats/specialist-mark';

describe('SpecialistMark', () => {
  it('draws the deterministic face without a dot unless asked', () => {
    const { container } = render(<SpecialistMark variant={3} name="طبيب أسنان" />);

    expect(container.querySelector('.bg-emerald-500')).toBeNull();
    expect(screen.queryByText('متَّصلة الآن')).toBeNull();
  });

  it('carries the one dot and its words when a specialist is shown (ADR 0262)', () => {
    const { container } = render(
      <SpecialistMark variant={3} name="طبيب أسنان" online onlineLabel="متَّصلة الآن" />
    );

    expect(container.querySelector('.bg-emerald-500')).not.toBeNull();
    expect(screen.getByText('متَّصلة الآن')).toBeInTheDocument();
  });

  it('moves the dot away from a card’s camera badge', () => {
    const { container } = render(
      <SpecialistMark variant={3} name="طبيب أسنان" online presenceSide="start" />
    );

    expect(container.querySelector('.bg-emerald-500')?.className).toContain('start-0');
  });
});
