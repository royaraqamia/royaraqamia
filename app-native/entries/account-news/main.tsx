import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/account/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { AccountNewsDocument } from './app';

/**
 * `/account/news` (#2507): the source checklist and the member's own feeds from the device tier.
 */
adoptRoute();
mountDocument(<AccountNewsDocument />, '/account/news');
