import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/mcp/app.css';

import { mountDocument } from '../../document';
import { adoptRoute, segmentOf } from '../../route';

import { McpConnectionDocument } from './app';

/**
 * `/mcp/apps/[id]` (#2507): one connection's tools and permissions from the device tier.
 */
const route = adoptRoute();
const connectionId = segmentOf(route.path, '/mcp/apps/') ?? '';

mountDocument(<McpConnectionDocument connectionId={connectionId} />, '/mcp/apps/[id]');
