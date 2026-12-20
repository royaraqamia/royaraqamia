import { createCertificate, listCertificates } from '@/backend/controllers/certificates';
import { defineRoute } from '@/backend/transport/route';
import type { CertificateIntakeInput } from '@/shared/contracts/certificates';

export const GET = defineRoute(
  { who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, request }) => {
      const { searchParams } = new URL(request.url);
      const page = Number(searchParams.get('page') ?? '1') || 1;
      const pageSize = Number(searchParams.get('pageSize') ?? '20') || 20;
      const search = searchParams.get('search') ?? '';
      return listCertificates(identity, page, pageSize, search);
    },
  }
);

export const POST = defineRoute(
  { who: 'admin', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body }) =>
      createCertificate(
        identity,
        (body ?? {}) as {
          formData: CertificateIntakeInput;
          customCode?: string;
        }
      ),
  }
);
