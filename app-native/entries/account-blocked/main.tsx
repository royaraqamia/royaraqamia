import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/account/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { AccountBlockedDocument } from './app';

/**
 * `/account/blocked` (#2507): the blocked list from the sensitive device tier.
 */
adoptRoute();
mountDocument(<AccountBlockedDocument />, '/account/blocked');
