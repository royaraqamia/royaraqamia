'use client';

import { useEffect, useState } from 'react';

import type { PublicCertificate } from '@/shared/contracts/certificates';
import { verifyCertificateAttempt } from '@/frontend/api/certificates';
import { VerifyErrorState } from '@/frontend/ui/verify/verify-error-state';
import { VerifyLoadingState } from '@/frontend/ui/verify/verify-loading-state';
import { VERIFY_COPY } from '@/frontend/ui/verify/verify-copy';
import { CertificateFound, NotFoundState } from './verify-client';

type LiveVerdict =
  | { kind: 'checking' }
  | { kind: 'found'; certificate: PublicCertificate }
  | { kind: 'notFound' }
  | { kind: 'rateLimited'; message: string }
  | { kind: 'unreachable' };

/**
 * The bundled `/verify/[code]` document (#2510): a shell and a live verdict.
 *
 * The site page resolves the certificate in its server render. The bundle has
 * no server, and a cached verdict is the one thing this screen must never paint
 * (ADR-0031's 2026-12-13 amendment): it asks `/api/certificates/verify` on every
 * mount and keeps no snapshot. A request that never left is `unreachable` — the
 * screen says it cannot verify now instead of guessing "not found" or painting
 * an earlier answer. This module lives apart from `verify-client.tsx` so the
 * site's `/verify/[code]` bundle does not carry the app-only live states.
 */
export function VerifyLiveClient({ code }: { code: string }) {
  const [verdict, setVerdict] = useState<LiveVerdict>({ kind: 'checking' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setVerdict({ kind: 'checking' });

    void verifyCertificateAttempt(code).then((outcome) => {
      if (!active) return;
      if (outcome.kind === 'unreachable') {
        setVerdict({ kind: 'unreachable' });
        return;
      }

      const { result } = outcome;
      if (result.success && result.certificate) {
        setVerdict({ kind: 'found', certificate: result.certificate });
      } else if (result.rateLimited) {
        setVerdict({
          kind: 'rateLimited',
          message: result.error ?? VERIFY_COPY.rateLimitedBody,
        });
      } else {
        setVerdict({ kind: 'notFound' });
      }
    });

    return () => {
      active = false;
    };
  }, [code, attempt]);

  const retry = () => setAttempt((value) => value + 1);

  if (verdict.kind === 'found') {
    return <CertificateFound certificate={verdict.certificate} />;
  }

  if (verdict.kind === 'notFound') {
    return <NotFoundState code={code} />;
  }

  return (
    <div
      dir="rtl"
      className="relative w-full overflow-x-hidden bg-background text-foreground py-10 md:py-20 px-4"
    >
      <div className="relative z-10 w-full max-w-3xl mx-auto">
        {verdict.kind === 'checking' ? (
          <VerifyLoadingState title={VERIFY_COPY.busyTitle} body={VERIFY_COPY.busyBody} />
        ) : verdict.kind === 'rateLimited' ? (
          <VerifyErrorState
            title={VERIFY_COPY.rateLimitedTitle}
            subtitle={VERIFY_COPY.rateLimitedBody}
            message={verdict.message}
            badge={VERIFY_COPY.rateLimitedBadge}
            retryLabel={VERIFY_COPY.retry}
            onRetry={retry}
          />
        ) : (
          <VerifyErrorState
            title={VERIFY_COPY.unreachableTitle}
            subtitle={VERIFY_COPY.unreachableBody}
            badge={VERIFY_COPY.unreachableBadge}
            retryLabel={VERIFY_COPY.retry}
            onRetry={retry}
          />
        )}
      </div>
    </div>
  );
}
