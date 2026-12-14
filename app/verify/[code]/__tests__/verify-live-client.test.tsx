import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const { verifyCertificateAttempt } = vi.hoisted(() => ({
  verifyCertificateAttempt: vi.fn(),
}));

vi.mock('@/frontend/api/certificates', () => ({ verifyCertificateAttempt }));
vi.mock('@/frontend/ui/certificate-qr-code-client', () => ({
  CertificateQRCodeClient: () => <div data-testid="qr" />,
}));
vi.mock('next/link', () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

import { MotionRoot } from '@/frontend/ui/MotionRoot';
import { VerifyLiveClient } from '../verify-live-client';

const CODE = 'COMP-2026-A1B2C3D4';
const CERTIFICATE = {
  id: 'c-1',
  certificate_code: CODE,
  student_name: 'طالب',
  course_name: 'دورة',
  issue_date: '2026-01-01',
  expiration_date: null,
  grade_or_status: null,
  created_at: '2026-01-01T00:00:00.000Z',
};

function renderLive() {
  return render(
    <MotionRoot>
      <VerifyLiveClient code={CODE} />
    </MotionRoot>
  );
}

beforeEach(() => {
  verifyCertificateAttempt.mockReset();
  window.localStorage.clear();
});

afterEach(cleanup);

describe('VerifyLiveClient', () => {
  it('asks live and paints the verified certificate', async () => {
    verifyCertificateAttempt.mockResolvedValue({
      kind: 'answered',
      result: { success: true, certificate: CERTIFICATE },
    });

    renderLive();

    expect(await screen.findByText('طالب')).toBeInTheDocument();
    expect(verifyCertificateAttempt).toHaveBeenCalledWith(CODE);
  });

  it('refuses a verdict when the check cannot reach the server', async () => {
    verifyCertificateAttempt.mockResolvedValue({ kind: 'unreachable' });

    renderLive();

    expect(await screen.findByText('تعذّر الوصول إلى الخادم')).toBeInTheDocument();
    expect(screen.queryByText('صالحة ومُعتمَدَة')).not.toBeInTheDocument();
    expect(screen.queryByText('شهادة غير موجودة')).not.toBeInTheDocument();
  });

  it('shows a revoked or unknown code as not found, never as valid', async () => {
    verifyCertificateAttempt.mockResolvedValue({
      kind: 'answered',
      result: { success: false, error: 'لم يتم العثور على شهادة بهذا الرمز أو أن الرمز غير صالح.' },
    });

    renderLive();

    expect(await screen.findByText('شهادة غير موجودة')).toBeInTheDocument();
    expect(screen.queryByText('صالحة ومُعتمَدَة')).not.toBeInTheDocument();
  });

  it('paints no cached verdict even when storage holds one for the same code', async () => {
    window.localStorage.setItem(
      `royaraqamia:snapshot:public:/verify/${CODE}`,
      JSON.stringify({
        v: 1,
        route: `/verify/${CODE}`,
        data: { certificate: CERTIFICATE },
      })
    );
    verifyCertificateAttempt.mockResolvedValue({ kind: 'unreachable' });

    renderLive();

    expect(await screen.findByText('تعذّر الوصول إلى الخادم')).toBeInTheDocument();
    expect(screen.queryByText('طالب')).not.toBeInTheDocument();
    expect(screen.queryByText('صالحة ومُعتمَدَة')).not.toBeInTheDocument();
  });
});
