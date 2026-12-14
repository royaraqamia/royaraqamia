import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/u/app.css';

import { mountDocument } from '../../document';
import { adoptRoute, segmentOf } from '../../route';

import { ProfileFollowersDocument } from './app';

/**
 * `/u/[username]/followers` (#2506): the caller's own follower list, one
 * document for every handle. The private read is `/api/me/follows`.
 */
const route = adoptRoute();
const handle = segmentOf(route.path, '/u/', '/followers') ?? '';

mountDocument(<ProfileFollowersDocument handle={handle} />, '/u/[username]/followers');
