import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';

import { LinkQrModal } from '../link-qr-modal';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const { toString, toDataURL } = vi.hoisted(() => ({
  toString: vi.fn().mockResolvedValue('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
  toDataURL: vi.fn(),
}));

vi.mock('qrcode', () => ({ default: { toString, toDataURL } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

describe('LinkQrModal', () => {
  it('opens the generated QR as a large picture in the in-app reader', async () => {
    toDataURL.mockResolvedValue(PNG);
    render(<LinkQrModal code="abc" baseUrl="https://rvq.me" open onOpenChange={vi.fn()} />);

    const door = await screen.findByRole('button', { name: 'فتح رمز الـ QR' });
    fireEvent.click(door);

    const viewer = await screen.findByRole('dialog', { name: 'linksnap-abc.png' });
    expect(within(viewer).getByRole('img', { name: 'linksnap-abc.png' })).toHaveAttribute(
      'src',
      PNG
    );
    expect(toDataURL).toHaveBeenCalledWith(
      expect.stringContaining('abc'),
      expect.objectContaining({ width: 480 })
    );
  });
});
