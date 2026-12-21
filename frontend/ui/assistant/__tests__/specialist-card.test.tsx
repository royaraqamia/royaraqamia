import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

import { SpecialistCard } from '@/frontend/ui/assistant/specialist-card';
import type { TeamSpecialist } from '@/shared/contracts/team';

const ENTRY: TeamSpecialist = {
  key: 'dentist',
  division: 'healthcare',
  nameAr: 'طبيب أسنان',
  roleAr: 'يراجع صحة الفم والأسنان ويقترح الخطوة التالية.',
  markVariant: 3,
  scope: 'advises',
  requiredApps: [],
};

const noop = vi.fn();

function renderCard(entry: TeamSpecialist = ENTRY) {
  return render(
    <SpecialistCard
      entry={entry}
      identity={null}
      memberId="member-1"
      onlineLabel="متَّصلة الآن"
      onStart={noop}
      onEditIdentity={noop}
      onEditAvatar={noop}
      editing={false}
    />
  );
}

describe('SpecialistCard', () => {
  it('is a plain card, not a region landmark (#2236)', () => {
    renderCard();

    expect(screen.queryByRole('region')).toBeNull();
    expect(document.querySelector('section[aria-label]')).toBeNull();
    expect(
      screen.getByRole('button', { name: /طبيب أسنان — مشورة\. محادثة جديدة/ })
    ).toBeInTheDocument();
  });

  it('shows the always-on dot and its words for the assistant’s chosen voice (ADR 0262)', () => {
    renderCard();

    expect(screen.getByText('متَّصلة الآن')).toBeInTheDocument();
    expect(document.querySelector('.bg-emerald-500')).not.toBeNull();
  });

  it('keeps the dot when the specialist still needs an app connected', () => {
    renderCard({
      ...ENTRY,
      requiredApps: [{ id: 'github', name: 'GitHub', connected: false }],
    });

    expect(screen.getByText('متَّصلة الآن')).toBeInTheDocument();
    expect(document.querySelector('.bg-emerald-500')).not.toBeNull();
    expect(screen.getByRole('link', { name: /ربط التطبيق/ })).toBeInTheDocument();
  });
});
