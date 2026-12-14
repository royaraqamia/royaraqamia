import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/community/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { CommunityFollowingDocument } from './app';

/**
 * `/community/following` (#2506): the member's own feed. The rows are one
 * member's follows, so the read is sensitive and identity-partitioned
 * (`useCachedRead`, ADR-0268); a guest paints the same three empty sentences the
 * page does.
 */
adoptRoute();

mountDocument(<CommunityFollowingDocument />, '/community/following');
