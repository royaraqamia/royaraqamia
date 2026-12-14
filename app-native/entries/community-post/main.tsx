import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/community/app.css';

import { mountDocument } from '../../document';
import { adoptRoute, segmentOf } from '../../route';

import { CommunityPostDocument } from './app';

/**
 * `/community/[slug]` (#2506): one document for every published post. The slug
 * comes from the address the shell handed it (`?__route=/community/<slug>`),
 * and the post, its tags and its mention handles are one device read.
 */
const route = adoptRoute();
const slug = segmentOf(route.path, '/community/') ?? '';

mountDocument(<CommunityPostDocument slug={slug} />, '/community/[slug]');
