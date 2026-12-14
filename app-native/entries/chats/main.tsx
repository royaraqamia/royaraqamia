import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/chats/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { ChatsDocument } from './app';

/**
 * `/chats` (#2506): the conversation list from the Local Store snapshot, with
 * the new-chat door; offline it paints the last roster it had.
 */
adoptRoute();

mountDocument(<ChatsDocument />, '/chats');
