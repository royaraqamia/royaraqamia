import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/rates/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { RatesDocument } from './app';

/**
 * /rates (#2505): the last board with its timestamp, revalidated behind it.
 */
adoptRoute();

mountDocument(<RatesDocument />, '/rates');
