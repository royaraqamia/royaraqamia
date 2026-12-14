import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/spendtrack/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { SpendtrackDocument } from './app';

/**
 * /spendtrack (#2505): the dashboard, painted from the Local Store.
 */
adoptRoute();

mountDocument(<SpendtrackDocument />, '/spendtrack');
