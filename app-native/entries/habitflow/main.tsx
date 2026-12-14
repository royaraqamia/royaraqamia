import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/habitflow/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { HabitflowDocument } from './app';

/**
 * /habitflow (#2505): the dashboard, painted from the Local Store.
 */
adoptRoute();

mountDocument(<HabitflowDocument />, '/habitflow');
