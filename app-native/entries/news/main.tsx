import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/news/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { NewsDocument } from './app';

/**
 * /news (#2505): the digest, offline from its device snapshot.
 */
adoptRoute();

mountDocument(<NewsDocument />, '/news');
