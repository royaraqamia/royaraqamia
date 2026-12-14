import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/account/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { AccountLinksDocument } from './app';

/**
 * `/account/links` (#2507): the shortened links from the Local Store.
 */
adoptRoute();
mountDocument(<AccountLinksDocument />, '/account/links');
