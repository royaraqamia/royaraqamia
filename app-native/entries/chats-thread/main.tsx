import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/chats/app.css';

import { mountDocument } from '../../document';
import { adoptRoute, segmentOf } from '../../route';

import { ChatThreadDocument } from './app';

/**
 * `/chats/[id]` (#2506): one document for every conversation, so the id comes
 * from the address the shell handed it (`?__route=/chats/<id>`).
 */
const route = adoptRoute();
const conversationId = segmentOf(route.path, '/chats/') ?? '';

mountDocument(<ChatThreadDocument conversationId={conversationId} />, '/chats/[id]');
