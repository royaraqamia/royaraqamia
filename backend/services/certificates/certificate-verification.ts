import type { CertificatesReader } from '@/backend/repositories/certificates/certificates-repository';
import { HTTP_FAILURE_COPY } from '@/backend/transport/failure-copy';
import {
  toPublicCertificate,
  CERT_CODE_REGEX,
  type Certificate,
  type VerifyResult,
} from '@/shared/contracts/certificates';
import { logger } from '@/backend/shared/logger';
import { isRepositoryError } from '@/backend/shared/repository-error';

export { CERT_CODE_REGEX };

/**
 * The two ceilings this route owns, exported because the descriptor installs
 * them (#2470): the seam builds the same policy the service used to.
 * 20 requests per 60 seconds per IP, 5 per code (anti-enumeration).
 */
export const CERTIFICATE_IP_LIMIT = 20;
export const CERTIFICATE_CODE_LIMIT = 5;
export const CERTIFICATE_RATE_WINDOW_MS = 60_000;

export const CERTIFICATE_RATE_LIMITED_ERROR = 'تم تجاوز الحد المسموح. الرجاء المحاولة بعد دقيقة.';

export const CERTIFICATE_CODE_FORMAT_ERROR =
  'صيغة الرمز غير صالحة. الصِّيغة الصحيحة: COMP-YYYY-XXXXXXXX';

/**
 * The closed set of outcomes the verifier may report (#2452).
 *
 * This endpoint's input is a secret — a code stands between the public and a
 * student's name — and it is unauthenticated. So the report is a union with no
 * string field a caller can reach: there is no `code`, no `student_name` and no
 * `ip` for a call site to pass, which makes "telemetry carries no caller input"
 * a contract the compiler holds rather than a note a reviewer has to remember.
 * A correlation value, if one is ever needed, is derived server-side.
 */
export type CertificateVerificationReport =
  | { kind: 'invalid-format' }
  | { kind: 'rate-limited'; scope: 'ip' | 'code' }
  | { kind: 'not-found' }
  | { kind: 'verified' };

/** Fixed server-side wording per outcome; the kind is the only variable. */
export const CERTIFICATE_REPORT_MESSAGES = {
  'invalid-format': 'Invalid certificate code format',
  'rate-limited': 'Certificate verification rate limit exceeded',
  'not-found': 'Certificate not found',
  verified: 'Certificate verified successfully',
} as const satisfies Record<CertificateVerificationReport['kind'], string>;

export interface CertificateVerifierDeps {
  repository: CertificatesReader;
  checkRateLimit: (
    key: string,
    limit: number,
    windowMs: number,
    options?: { failClosed?: boolean }
  ) => Promise<boolean>;
  report: (report: CertificateVerificationReport) => void;
  captureException: (error: unknown, options?: { extra?: Record<string, unknown> }) => void;
}

/**
 * Certificate verification is a public, read-only operation — the
 * certificates table has an explicit RLS policy allowing public SELECT,
 * so the service role key is not needed and should not be used here.
 *
 * Constructor accepts injected dependencies (repository, rate limiter, telemetry)
 * so the verification logic is fully unit-testable without Supabase, Redis,
 * or Sentry.
 */
export class CertificateVerifier {
  constructor(private readonly deps: CertificateVerifierDeps) {}

  async getCertificateByCode(code: string): Promise<Certificate | null> {
    return this.deps.repository.getByCode(code.trim().toUpperCase());
  }

  async getCodes(): Promise<string[]> {
    return this.deps.repository.getCodes();
  }

  /**
   * The lookup half, without a ceiling: the descriptor has already run both
   * limits and the format check (#2470), so the HTTP route calls this. The
   * chat and MCP paths keep `verifyCertificateByCode`, which owns the gate for
   * callers that are not behind the transport seam.
   *
   * The outcome is reported here because only this layer knows whether the code
   * resolved; the message and tags are the caller's rule (ADR-0276).
   */
  async lookupVerified(
    code: string,
    report: (outcome: CertificateVerificationReport) => void = this.deps.report
  ): Promise<VerifyResult> {
    // Database lookup — uses publishable key, not service role
    const certificate = await this.deps.repository.getByCode(code);

    if (!certificate) {
      report({ kind: 'not-found' });
      return {
        success: false,
        error: 'لم يتم العثور على شهادة بهذا الرمز أو أن الرمز غير صالح.',
      };
    }

    report({ kind: 'verified' });
    return { success: true, certificate: toPublicCertificate(certificate) };
  }

  async verifyCertificateByCode(code: string, ip: string): Promise<VerifyResult> {
    try {
      const sanitized = code.trim().toUpperCase();

      // The ceiling is the first thing a request meets (#2452). It used to sit
      // behind format validation, so a malformed code — caller-controlled bytes
      // — was answered, and reported, for a caller who was already over the
      // limit; the limit protected the database but not the reporting.
      if (
        !(await this.deps.checkRateLimit(
          `verify:${ip}`,
          CERTIFICATE_IP_LIMIT,
          CERTIFICATE_RATE_WINDOW_MS,
          {
            failClosed: true,
          }
        ))
      ) {
        this.deps.report({ kind: 'rate-limited', scope: 'ip' });
        return { success: false, error: CERTIFICATE_RATE_LIMITED_ERROR, rateLimited: true };
      }

      // Format validation runs below the ceiling and above the code-keyed
      // limiter, so only a well-formed code may create a key in that store.
      if (!CERT_CODE_REGEX.test(sanitized)) {
        // Not an incident: a malformed request is answered and forgotten. The
        // report stays so an unusually high count is still visible.
        this.deps.report({ kind: 'invalid-format' });
        return { success: false, error: CERTIFICATE_CODE_FORMAT_ERROR };
      }

      // Rate limiting - Code level (anti-enumeration)
      if (
        !(await this.deps.checkRateLimit(
          `verify:${sanitized}`,
          CERTIFICATE_CODE_LIMIT,
          CERTIFICATE_RATE_WINDOW_MS,
          { failClosed: true }
        ))
      ) {
        this.deps.report({ kind: 'rate-limited', scope: 'code' });
        return { success: false, error: CERTIFICATE_RATE_LIMITED_ERROR, rateLimited: true };
      }

      // `await`, so a repository failure is caught by this try rather than
      // returned as a rejection past it.
      return await this.lookupVerified(sanitized);
    } catch (e) {
      // A repository failure already logged and reported at the seam; it must
      // reach the controller as a failure, not masquerade as "not found".
      if (isRepositoryError(e)) throw e;
      // No code and no IP: the unexpected-error path is the one a caller
      // triggers cheaply, so it carries the least data of all.
      logger.error('Unexpected error in verifyCertificateByCode', { error: String(e) });
      this.deps.captureException(e, { extra: { source: 'verifyCertificateByCode' } });
      return {
        success: false,
        error: HTTP_FAILURE_COPY.unexpected,
      };
    }
  }
}

export function createCertificateVerifier(deps: CertificateVerifierDeps): CertificateVerifier {
  return new CertificateVerifier(deps);
}
