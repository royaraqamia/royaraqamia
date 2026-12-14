import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/community/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { CommunityDocument } from './app';

/**
 * `/community` (#2506): the public hub, painted from the device's copy of the
 * feed and the roster and revalidated behind it (ADR-0268). The snapshot store
 * is public, so a guest reads the same first frame a member does.
 */
adoptRoute();

mountDocument(<CommunityDocument />, '/community');
