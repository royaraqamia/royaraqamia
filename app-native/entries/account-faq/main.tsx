import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/account/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { AccountFaqDocument } from './app';

/**
 * `/account/faq` (#2507): the public questions and answers, static bytes.
 */
adoptRoute();
mountDocument(<AccountFaqDocument />, '/account/faq');
