import { AssistantHomeView } from '@/frontend/ui/assistant/assistant-home-view';

/**
 * `/assistant`: the member's own assistant page (ADR-0224).
 *
 * A data-free shell: the read and the guard live in the client view, so the
 * document carries no member data and is prerendered like the other account
 * shells (#2117). The edge can cache the frame while the identity stays behind
 * the `no-store` API it is read from. Prerendering also gives perf:check an
 * `.next` HTML file to price instead of leaving this route to the daily audit.
 */
export default function AssistantPage() {
  return <AssistantHomeView />;
}
