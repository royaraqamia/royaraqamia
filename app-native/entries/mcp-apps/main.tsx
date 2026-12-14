import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/mcp/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { McpAppsDocument } from './app';

/**
 * `/mcp/apps` (#2507): the marketplace's three tabs, from the device tier.
 */
adoptRoute();
mountDocument(<McpAppsDocument />, '/mcp/apps');
