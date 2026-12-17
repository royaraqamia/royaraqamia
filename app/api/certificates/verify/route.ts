import {
  CERTIFICATE_CODE_FORMAT_ERROR,
  certificateVerifyCodePolicy,
  certificateVerifyIpPolicy,
  verifyCertificateWithinCeiling,
  type CertificateVerificationReport,
} from '@/backend/controllers/certificates';
import { jsonResult } from '@/backend/transport/http-result';
import { defineRoute, type RouteFacts, type RouteOptions } from '@/backend/transport/route';
import { CERT_CODE_REGEX } from '@/shared/contracts/certificate-code';

/**
 * Public certificate verification (#2452, #2470).
 *
 * The four facts are the seam's, and the order is the one #2452 established by
 * hand: the IP ceiling first, then the body, then format validation, then the
 * code-keyed ceiling, then the lookup. `ip+code` is the descriptor's spelling of
 * that order, so no future edit can put the report in front of the ceiling.
 *
 * Both refusals keep the 200 body this endpoint has always answered with
 * (`{ success: false, rateLimited: true }`), and each reports its own closed
 * outcome: `rate-limited` with the `scope` of the ceiling that refused, or
 * `invalid-format` before any keyed store sees an arbitrary code.
 */
function certificateCodeOf(body: unknown): string {
  if (body === null || typeof body !== 'object') return '';
  const code = (body as { code?: unknown }).code;
  return typeof code === 'string' ? code : '';
}

/** Fixes the outcome union without losing the facts literal's inference. */
function defineVerificationRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, Record<string, string>, CertificateVerificationReport>
) {
  return defineRoute<F, Record<string, string>, CertificateVerificationReport>(facts, options);
}

export const POST = defineVerificationRoute(
  { who: 'public', limiter: 'ip+code', body: 'json', telemetry: 'outcome' },
  {
    limiters: {
      ip: (ip) => certificateVerifyIpPolicy(ip),
      code: ({ body, report }) => {
        const sanitized = certificateCodeOf(body).trim().toUpperCase();
        // Format validation sits above the code-keyed store, so only a
        // well-formed code can create a key in it (#2452).
        if (!CERT_CODE_REGEX.test(sanitized)) {
          report({ kind: 'invalid-format' });
          return jsonResult(200, { success: false, error: CERTIFICATE_CODE_FORMAT_ERROR });
        }
        return certificateVerifyCodePolicy(sanitized);
      },
    },
    whenLimited: (message, report, limiter) => {
      report({ kind: 'rate-limited', scope: limiter === 'code' ? 'code' : 'ip' });
      return jsonResult(200, { success: false, error: message, rateLimited: true });
    },
    handler: async ({ body, report }) =>
      verifyCertificateWithinCeiling(certificateCodeOf(body).trim().toUpperCase(), report),
  }
);
