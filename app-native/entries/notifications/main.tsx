import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/notifications/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { NotificationsDocument } from './app';

/**
 * `/notifications` (#2506): the bell's last state, painted from the device tier
 * (`useCachedRead`, sensitive, ADR-0268) and revalidated behind it.
 */
adoptRoute();

mountDocument(<NotificationsDocument />, '/notifications');
