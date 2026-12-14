import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/u/app.css';

import { mountDocument } from '../../document';
import { adoptRoute, segmentOf } from '../../route';

import { ProfileFollowingDocument } from './app';

/**
 * `/u/[username]/following` (#2506): the caller's own following list, one
 * document for every handle. Same private read and rules as the follower list.
 */
const route = adoptRoute();
const handle = segmentOf(route.path, '/u/', '/following') ?? '';

mountDocument(<ProfileFollowingDocument handle={handle} />, '/u/[username]/following');
