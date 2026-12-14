import type { Certificate, VerifyResult } from '@/shared/contracts/certificates';
import { ApiError, request, requestAnswer } from '@/frontend/transport/http';

export type AdminCertificate = Certificate;

export interface AdminActionResult {
  success: boolean;
  data?: AdminCertificate;
  error?: string;
  fieldErrors?: Record<string, string>;
}

export async function getCertificates(
  page = 1,
  pageSize = 20,
  search = ''
): Promise<{ data: AdminCertificate[]; total: number }> {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (search) params.set('search', search);
  // It throws rather than answering an empty page: an admin list that is empty
  // because the request never arrived is the silent failure ADR-0031 forbids
  // (#368).
  return await request<{ data: AdminCertificate[]; total: number }>(
    `/api/certificates?${params.toString()}`
  );
}

export async function getCertificateById(id: string): Promise<AdminCertificate | null> {
  try {
    return await request<AdminCertificate>(`/api/certificates/${encodeURIComponent(id)}`);
  } catch (error) {
    // A 404 is the answer "this certificate is not there". Anything else — the
    // request never left, or the server answered with a failure — means we do
    // not know, and the editor must say so rather than render an empty form
    // (#368).
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export async function createCertificate(
  formData: {
    student_name: string;
    course_name: string;
    issue_date: string;
    expiration_date?: string;
    grade_or_status?: string;
    recipient_user_ids?: string[];
  },
  customCode?: string
): Promise<AdminActionResult> {
  try {
    return await request<AdminActionResult>('/api/certificates', {
      method: 'POST',
      body: JSON.stringify({ formData, customCode }),
    });
  } catch (error) {
    return error instanceof Error ? { success: false, error: error.message } : { success: false };
  }
}

export async function updateCertificate(
  id: string,
  formData: {
    student_name: string;
    course_name: string;
    issue_date: string;
    expiration_date?: string;
    grade_or_status?: string;
    recipient_user_ids?: string[];
  }
): Promise<AdminActionResult> {
  try {
    return await request<AdminActionResult>(`/api/certificates/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(formData),
    });
  } catch (error) {
    return error instanceof Error ? { success: false, error: error.message } : { success: false };
  }
}

export async function deleteCertificate(id: string): Promise<AdminActionResult> {
  try {
    return await request<AdminActionResult>(`/api/certificates/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  } catch (error) {
    return error instanceof Error ? { success: false, error: error.message } : { success: false };
  }
}

export async function verifyCertificate(code: string): Promise<VerifyResult> {
  try {
    return await request<VerifyResult>('/api/certificates/verify', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
  } catch {
    return { success: false, error: 'حدث خطأ غير مُتوقَّع. الرَّجاء المحاولة مرَّة أخرى.' };
  }
}

/**
 * What one check came to, told apart from the answer (#658).
 *
 * [verifyCertificate] folds a dead radio into a generic sentence, which is right
 * for the scan page — it offers the link instead of the card either way — and
 * wrong for the verify page, whose visitor has *not* been told the certificate is
 * unknown when the request never left. The app draws the same distinction
 * (`VerifyUiState.Unreachable`), and both clients word it from one copy source.
 */
export type VerifyAttempt = { kind: 'answered'; result: VerifyResult } | { kind: 'unreachable' };

export async function verifyCertificateAttempt(code: string): Promise<VerifyAttempt> {
  try {
    const { data } = await requestAnswer<VerifyResult>('/api/certificates/verify', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
    return { kind: 'answered', result: data };
  } catch (error) {
    if (error instanceof ApiError && error.isNetworkError) return { kind: 'unreachable' };
    return { kind: 'answered', result: { success: false } };
  }
}
