import type { Metadata } from 'next';

import { AgentConsoleView } from '@/frontend/ui/admin/agent-console/agent-console-view';

export const metadata: Metadata = {
  title: 'لوحة الوكيل',
  description: 'ما فعله الوكيل وما أُذن له به وما كلّفه وأين فشل، بلا نص من محادثات الأعضاء.',
};

export default function AdminAgentConsolePage() {
  return <AgentConsoleView />;
}
