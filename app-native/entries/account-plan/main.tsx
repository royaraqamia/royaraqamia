import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/account/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { AccountPlanDocument } from './app';

/**
 * `/account/plan` (#2507): the plan and its activation history from the device tier.
 */
adoptRoute();
mountDocument(<AccountPlanDocument />, '/account/plan');
