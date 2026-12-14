import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/assistant/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { AssistantDocument } from './app';

/**
 * `/assistant` (#2507): the member's assistant home from its cached identity read.
 */
adoptRoute();
mountDocument(<AssistantDocument />, '/assistant');
