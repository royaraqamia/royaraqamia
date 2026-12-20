import { normalizePage, normalizePageSize } from '@/backend/controllers/admin-list';
import {
  createAdminCertificatesService,
  lookupVerifiedCertificate,
} from '@/backend/config/certificates';
import type { RateLimitPolicy } from '@/backend/config/rate-limiter';
import {
  CertificateCodeFormatError,
  CertificateDuplicateCodeError,
  CertificateValidationError,
} from '@/backend/services/certificates/certificates-service';
import {
  CERTIFICATE_CODE_LIMIT,
  CERTIFICATE_IP_LIMIT,
  CERTIFICATE_RATE_LIMITED_ERROR,
  CERTIFICATE_RATE_WINDOW_MS,
  type CertificateVerificationReport,
} from '@/backend/services/certificates/certificate-verification';
import type { AdminIdentity } from '@/backend/transport/admin-handler';
import { mapHandlerError } from '@/backend/transport/authenticated-handler';
import { HTTP_FAILURE_COPY } from '@/backend/transport/failure-copy';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import { isRepositoryError } from '@/backend/shared/repository-error';
import type { Certificate, CertificateIntakeInput } from '@/shared/contracts/certificates';

type AdminCertificate = Certificate;

interface AdminActionResult {
  success: boolean;
  data?: AdminCertificate;
  error?: string;
  fieldErrors?: Record<string, string>;
}

type CertificateInput = CertificateIntakeInput;

export { CERTIFICATE_CODE_FORMAT_ERROR } from '@/backend/services/certificates/certificate-verification';
export type { CertificateVerificationReport };

/** The certificate verifier's IP ceiling, installed by the route descriptor (#2470). */
export function certificateVerifyIpPolicy(ip: string): RateLimitPolicy {
  return {
    key: `verify:${ip}`,
    limit: CERTIFICATE_IP_LIMIT,
    windowMs: CERTIFICATE_RATE_WINDOW_MS,
    message: CERTIFICATE_RATE_LIMITED_ERROR,
    failClosed: true,
  };
}

/** The code-keyed ceiling, above the repository and below format validation. */
export function certificateVerifyCodePolicy(sanitizedCode: string): RateLimitPolicy {
  return {
    key: `verify:${sanitizedCode}`,
    limit: CERTIFICATE_CODE_LIMIT,
    windowMs: CERTIFICATE_RATE_WINDOW_MS,
    message: CERTIFICATE_RATE_LIMITED_ERROR,
    failClosed: true,
  };
}

/**
 * The Certificate domain errors an Admin request may surface. Returning `null`
 * lets the Admin adapter fall back to its own `500` body.
 */
function mapCertificateError(error: unknown): HttpResult | null {
  if (error instanceof CertificateValidationError) {
    return jsonResult(400, {
      success: false,
      error: error.message,
      fieldErrors: error.fieldErrors,
    } satisfies AdminActionResult);
  }
  if (error instanceof CertificateCodeFormatError) {
    return jsonResult(400, { success: false, error: error.message } satisfies AdminActionResult);
  }
  if (error instanceof CertificateDuplicateCodeError) {
    return jsonResult(409, { success: false, error: error.message } satisfies AdminActionResult);
  }
  return null;
}

export async function listCertificates(
  _identity: AdminIdentity,
  page: number,
  pageSize: number,
  search: string
): Promise<HttpResult> {
  return mapHandlerError(async () =>
    jsonResult(
      200,
      await createAdminCertificatesService().list(
        normalizePage(page),
        normalizePageSize(pageSize),
        search
      )
    )
  );
}

export async function getCertificateById(
  _identity: AdminIdentity,
  id: string
): Promise<HttpResult> {
  return mapHandlerError(async () => {
    const certificate = await createAdminCertificatesService().getById(id);
    return jsonResult(200, certificate ?? null);
  });
}

export async function createCertificate(
  identity: AdminIdentity,
  body: {
    formData: CertificateInput;
    customCode?: string;
  }
): Promise<HttpResult> {
  const { userId } = identity;
  return mapHandlerError(
    async () => {
      const data = await createAdminCertificatesService().create(
        body.formData,
        body.customCode,
        userId
      );
      return jsonResult(200, { success: true, data } satisfies AdminActionResult);
    },
    {
      mapError: mapCertificateError,
      whenFailed: { success: false, error: 'حدث خطأ أثناء إنشاء الشهادة' },
    }
  );
}

export async function updateCertificate(
  _identity: AdminIdentity,
  id: string,
  body: CertificateInput
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const data = await createAdminCertificatesService().update(id, body);
      return jsonResult(200, { success: true, data } satisfies AdminActionResult);
    },
    {
      mapError: mapCertificateError,
      whenFailed: { success: false, error: 'حدث خطأ أثناء تحديث الشهادة' },
    }
  );
}

export async function deleteCertificate(_identity: AdminIdentity, id: string): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      await createAdminCertificatesService().delete(id);
      return jsonResult(200, { success: true } satisfies AdminActionResult);
    },
    { whenFailed: { success: false, error: 'حدث خطأ أثناء حذف الشهادة' } }
  );
}

/**
 * The read behind the descriptor: the seam has already run the IP ceiling, the
 * format check and the code ceiling, so this path cannot be reached without
 * them. It answers the same 200 bodies the route did before #2470, including
 * the 500 that separates an outage from "not found".
 */
export async function verifyCertificateWithinCeiling(
  code: string,
  report: (outcome: CertificateVerificationReport) => void
): Promise<HttpResult> {
  try {
    return jsonResult(200, await lookupVerifiedCertificate(code, report));
  } catch (error) {
    // A repository failure is a real outage, not "certificate not found".
    if (isRepositoryError(error)) {
      return jsonResult(500, {
        success: false,
        error: 'تعذّر التَّحقُّق من الشهادة حاليًّا. الرجاء المحاولة بعد قليل.',
      });
    }
    return jsonResult(200, {
      success: false,
      error: HTTP_FAILURE_COPY.unexpected,
    });
  }
}
