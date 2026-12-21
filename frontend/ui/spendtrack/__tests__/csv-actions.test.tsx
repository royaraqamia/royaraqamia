import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';

import { CsvActions } from '../csv-actions';

const { exportExpensesCsv } = vi.hoisted(() => ({ exportExpensesCsv: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('@/frontend/api/spendtrack', () => ({
  exportExpensesCsv,
  importExpensesCsv: vi.fn(),
}));

describe('CsvActions export', () => {
  it('opens the produced CSV as code in the in-app reader', async () => {
    exportExpensesCsv.mockResolvedValue('date,amount,category\n2026-12-07,12.50,coffee\n');
    render(<CsvActions start="2026-12-01" end="2026-12-31" categories={[]} />);

    fireEvent.click(screen.getByRole('button', { name: /مشاركة ملف CSV/ }));

    expect(exportExpensesCsv).toHaveBeenCalledWith({
      start: '2026-12-01',
      end: '2026-12-31',
      categories: [],
    });
    const viewer = await screen.findByRole('dialog', { name: 'spendtrack.csv' });
    expect(await within(viewer).findByText(/date,amount,category/)).toBeInTheDocument();
    const trigger = within(viewer).getByRole('button', { name: 'إجراءات الملف' });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.pointerUp(trigger, { button: 0 });
    expect(
      within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'تنزيل' })
    ).toBeInTheDocument();
  });
});
