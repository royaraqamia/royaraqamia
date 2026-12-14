import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/account/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { AccountDocument } from './app';

/**
 * `/account` (#2507): the site's account screen, its profile and plan card from the device tier.
 */
adoptRoute();
mountDocument(<AccountDocument />, '/account');
