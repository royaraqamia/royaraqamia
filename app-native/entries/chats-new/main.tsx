import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/chats/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { NewChatDocument } from './app';

/**
 * `/chats/new` (#2506): the near-empty request screen a profile's «راسلني»
 * opens; the member and any existing thread arrive from the client.
 */
adoptRoute();

mountDocument(<NewChatDocument />, '/chats/new');
