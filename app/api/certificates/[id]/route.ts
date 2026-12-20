import {
  deleteCertificate,
  getCertificateById,
  updateCertificate,
} from '@/backend/controllers/certificates';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';
import type { CertificateIntakeInput } from '@/shared/contracts/certificates';

type IdParams = { id: string };

function defineIdRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, IdParams, RouteOutcome>
) {
  return defineRoute<F, IdParams>(facts, options);
}

export const GET = defineIdRoute(
  { who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params }) => getCertificateById(identity, params.id),
  }
);

export const PATCH = defineIdRoute(
  { who: 'admin', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, params, body }) =>
      updateCertificate(identity, params.id, (body ?? null) as CertificateIntakeInput),
  }
);

export const DELETE = defineIdRoute(
  { who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params }) => deleteCertificate(identity, params.id),
  }
);
