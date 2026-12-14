import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/athkar/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { AthkarDocument } from './app';

/**
 * /athkar (#2505): the morning sitting.
 */
adoptRoute();

mountDocument(<AthkarDocument />, '/athkar');
