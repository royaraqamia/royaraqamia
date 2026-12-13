import * as Sentry from '@sentry/nextjs';
import type { SupabaseClient } from '@supabase/supabase-js';
import { checkRateLimit } from '@/backend/config/rate-limiter';
import { createCertificatesRepository } from '@/backend/repositories/certificates';

// The container is the one place that names the implementation, so a caller that
// needs the repository itself (the assistant's tools, the MCP data plane) asks
// here rather than importing `backend/repositories` across a service boundary
// (`layers/no-cross-layer-import`).
export { createCertificatesRepository };

import { getAdminSupabase, getPublicSupabase } from '@/backend/config/supabase';
import {
  CERTIFICATE_REPORT_MESSAGES,
  createCertificateVerifier,
  type CertificateVerificationReport,
} from '@/backend/services/certificates/certificate-verification';
import {
  CertificatesService,
  type CertificateIssuedNotifier,
} from '@/backend/services/certificates/certificates-service';
import { createNotificationFanout, type NotificationFanout } from '@/backend/config/notifications';
import type { Database } from '@/backend/models/database.types';
import type { VerifyResult } from '@/shared/contracts/certificates';

/**
 * Default wiring used by server actions. Uses the publishable (anon) key
 * via getPublicSupabase so RLS applies for public read-only lookups.
 */
export function createDefaultCertificateVerifier(supabase?: SupabaseClient<Database>) {
  const client = supabase ?? getPublicSupabase();
  return createCertificateVerifier({
    repository: createCertificatesRepository(client),
    checkRateLimit,
    // The verifier hands over an outcome, never its input (#2452): the message
    // comes from the fixed set, and the kind is a low-cardinality tag. Nothing
    // the caller sent can reach the error tracker from this route.
    report: (report) =>
      Sentry.captureMessage(CERTIFICATE_REPORT_MESSAGES[report.kind], {
        level:
          report.kind === 'invalid-format' || report.kind === 'rate-limited' ? 'warning' : 'info',
        tags: {
          'certificate.outcome': report.kind,
          ...(report.kind === 'rate-limited' ? { 'certificate.scope': report.scope } : {}),
        },
      }),
    captureException: (error, options) => Sentry.captureException(error, options),
  });
}

export function verifyCertificateByCode(code: string, ip: string): Promise<VerifyResult> {
  return createDefaultCertificateVerifier().verifyCertificateByCode(code, ip);
}

/**
 * The lookup behind the descriptor (#2470): the route's `ip+code` ceilings and
 * the format check run at the transport seam, so this path only reads the
 * certificate and reports the outcome the seam turns into one Sentry message.
 */
export function lookupVerifiedCertificate(
  code: string,
  report: (outcome: CertificateVerificationReport) => void
): Promise<VerifyResult> {
  return createDefaultCertificateVerifier().lookupVerified(code, report);
}

/** Admin client wiring for certificate management endpoints. */
export function createAdminCertificatesService(
  supabase?: SupabaseClient<Database>
): CertificatesService {
  return createCertificatesService(supabase ?? getAdminSupabase());
}

export function createCertificatesService(supabase: SupabaseClient<Database>): CertificatesService {
  return new CertificatesService(
    createCertificatesRepository(supabase),
    createCertificateIssuedNotifier()
  );
}

/**
 * Fire-and-forget: when a certificate is issued with selected recipients, the
 * shared fan-out resolves them to existing users and delivers one batched
 * `certificate_issued` insert plus one push fan-out, never throwing. A stale id
 * is filtered out rather than failing the batch.
 *
 * Deliberate consequence: batched delivery bypasses the old per-recipient
 * 100/hr producer limit, consistent with the Training and Consultation
 * producers — issuance stays fast when a certificate goes to many recipients.
 */
export function createCertificateIssuedNotifier(
  fanOut: NotificationFanout = createNotificationFanout()
): CertificateIssuedNotifier {
  return ({ recipientUserIds, certificate }) => {
    void fanOut(
      {
        type: 'certificate_issued',
        title: 'تمَّ إصدار شهادة لك',
        body: `شهادة "${certificate.course_name}" باسم ${certificate.student_name} صادرة عن رؤيَة رقَميَّة.`,
        metadata: {
          certificateId: certificate.id,
          certificateCode: certificate.certificate_code,
          courseName: certificate.course_name,
        },
      },
      { recipientIds: recipientUserIds }
    );
  };
}
