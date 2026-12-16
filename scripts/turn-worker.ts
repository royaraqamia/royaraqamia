/**
 * The durable assistant turn runner (ADR-0233).
 *
 * A second process from the same image. It shares the code, the environment and
 * the database with the web process but none of the request's lifetime: a
 * closing tab, a deploy or a killed web container cannot take a turn with it.
 * One turn at a time, claimed by a single SQL statement, so two runners never
 * answer the same question.
 *
 * Bundled by `scripts/build-turn-worker.mjs` into `scripts/dist/turn-worker.mjs`
 * because the runtime image carries compiled assets, not TypeScript sources.
 */
import { createChatTurnRunnerService, createChatTurnWorkerWake } from '@/backend/config/chat';
import { logger } from '@/backend/shared/logger';

const runner = createChatTurnRunnerService({ wake: createChatTurnWorkerWake() });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    logger.info('Assistant turn runner stopping', { signal });
    runner.stop();
  });
}

logger.info('Assistant turn runner started');
await runner.run();
