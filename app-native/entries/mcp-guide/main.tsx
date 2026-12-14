import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/mcp/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { McpGuideDocument } from './app';

/**
 * `/mcp/guide` (#2507): the MCP guide, static bytes with the site's canonical server URL.
 */
adoptRoute();
mountDocument(<McpGuideDocument />, '/mcp/guide');
