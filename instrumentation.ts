import * as Sentry from '@sentry/nextjs';

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./sentry.server.config');

    // ADR-0199: one boot line and a memory sample every five minutes, so a
    // restart can be dated from the log stream instead of an emailed warning.
    // The MCP context cache is the one map that grows with connections, so its
    // size rides along on the sample (#2455).
    const { noteBoot, startMemoryTrace, MEMORY_TRACE_INTERVAL_MS } =
      await import('@/backend/shared/runtime-watch');
    const { tokenCacheStats } = await import('@/backend/services/mcp/token-cache');
    await noteBoot();
    startMemoryTrace(MEMORY_TRACE_INTERVAL_MS, () => ({ mcpTokenCache: tokenCacheStats() }));
  }

  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('./sentry.edge.config');
  }
}

export const onRequestError = Sentry.captureRequestError;
