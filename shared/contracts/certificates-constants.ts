/** The certificates contract's values, apart from its schemas. */

import type { Certificate, PublicCertificate } from './certificates';

export function toPublicCertificate(certificate: Certificate): PublicCertificate {
  return {
    id: certificate.id,
    certificate_code: certificate.certificate_code,
    student_name: certificate.student_name,
    course_name: certificate.course_name,
    issue_date: certificate.issue_date,
    expiration_date: certificate.expiration_date,
    grade_or_status: certificate.grade_or_status,
    created_at: certificate.created_at,
  };
}
