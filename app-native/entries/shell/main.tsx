import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';
import { matchBundledRouteWithParams } from '../../route-table';
import { preloadRoutePattern } from '../../shell-router';
import { initialiseHistoryIndex } from '../../shims/next-navigation';

import { ShellApp } from './app';

/**
 * The bundled app's one shell document (ADR-0287).
 *
 * It answers every member route through the client router in `ShellRouter`;
 * the address is adopted before the first render so a deep link opened at
 * `/index.html?__route=/news` reads as `/news` without a request.
 */
// The shell is a single-document router; native Back reads its index (ADR-0287).
(globalThis as { __royShellRouter?: boolean }).__royShellRouter = true;
initialiseHistoryIndex();
const route = adoptRoute();
const initial = matchBundledRouteWithParams(route.path);
if (initial) void preloadRoutePattern(initial.route.pattern).catch(() => undefined);

mountDocument(<ShellApp />, []);
