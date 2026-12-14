import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/marketing.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { PricingSubscribeDocument } from './app';

/**
 * `/pricing/subscribe` (#2507): the request form, its open-request state and the guest panel from the device tier.
 */
adoptRoute();
mountDocument(<PricingSubscribeDocument />, '/pricing/subscribe');
