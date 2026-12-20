/**
 * The durable assistant turn runner (ADR-0233).
 *
 * The worker now also drains `agent_tasks` continuously (#2676): reminders on
 * their own lane and model-bearing scheduled runs on the worker, so a slow
 * model call cannot hold a due reminder behind it or consume the HTTP cron's
 * 60-second deadline.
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
import { createAgentTaskRunnerService } from '@/backend/config/agent-tasks';
import { AgentTaskWorkerService } from '@/backend/services/agent/agent-task-worker';
import { logger } from '@/backend/shared/logger';

const runner = createChatTurnRunnerService({ wake: createChatTurnWorkerWake() });
const taskWorker = new AgentTaskWorkerService({ runner: createAgentTaskRunnerService() });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    logger.info('Assistant turn runner stopping', { signal });
    runner.stop();
    taskWorker.stop();
  });
}

logger.info('Assistant turn runner started');
await Promise.all([runner.run(), taskWorker.run()]);
