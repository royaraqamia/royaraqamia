import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/chats/app.css';
import '@/app/assistant/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { ChatsStartDocument } from './app';

/**
 * `/chats/start` (#2506): the two doors a conversation starts from. The people
 * half is the public visible directory, read through the device tier
 * (`/api/community/members`, ADR-0268); the team half loads on its tab.
 */
adoptRoute();

mountDocument(<ChatsStartDocument />, '/chats/start');
