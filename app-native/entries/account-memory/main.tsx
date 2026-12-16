import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/account/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { AccountMemoryDocument } from './app';

/**
 * `/account/memory` (#2593): the assistant's memory page from the sealed native cache.
 */
adoptRoute();
mountDocument(<AccountMemoryDocument />, '/account/memory');
