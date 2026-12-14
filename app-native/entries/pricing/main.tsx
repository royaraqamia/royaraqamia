import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/marketing.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { PricingDocument } from './app';

/**
 * `/pricing` (#2507): the plan cards from the device's cached catalogue.
 */
adoptRoute();
mountDocument(<PricingDocument />, '/pricing');
