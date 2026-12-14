import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/u/app.css';

import { mountDocument } from '../../document';
import { adoptRoute, segmentOf } from '../../route';

import { ProfileDocument } from './app';

/**
 * `/u/[username]` (#2506): one document for every member. The handle comes from
 * the address the shell handed it (`?__route=/u/<handle>`); the member, their
 * posts and the public counts are one device read.
 */
const route = adoptRoute();
const handle = segmentOf(route.path, '/u/') ?? '';

mountDocument(<ProfileDocument handle={handle} />, '/u/[username]');
