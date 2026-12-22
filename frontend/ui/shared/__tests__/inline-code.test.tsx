import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { InlineCode } from '../inline-code';

describe('InlineCode', () => {
  it('renders an isolated left-to-right code token in mono type', () => {
    render(<InlineCode>~/.codex/config.toml</InlineCode>);

    const code = screen.getByText('~/.codex/config.toml');
    expect(code.tagName).toBe('CODE');
    expect(code).toHaveAttribute('dir', 'ltr');
    expect(code).toHaveStyle({ unicodeBidi: 'isolate' });
    expect(code.className).toContain('font-mono');
  });

  it('keeps the isolation when a surface passes extra classes or props', () => {
    render(
      <InlineCode className="text-sm" data-testid="token">
        opencode.json
      </InlineCode>
    );

    const code = screen.getByTestId('token');
    expect(code).toHaveAttribute('dir', 'ltr');
    expect(code).toHaveStyle({ unicodeBidi: 'isolate' });
    expect(code.className).toContain('font-mono');
    expect(code.className).toContain('text-sm');
  });
});
