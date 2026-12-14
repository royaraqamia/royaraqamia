import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/cards/app.css';

import { mountDocument } from '../../document';
import { adoptRoute, segmentOf } from '../../route';

import { CardsSharedDocument } from './app';

/**
 * `/cards/shared/[token]` (#2510): one document for every share token. The
 * token comes from the route the shell handed it (`?__route=...`), and the deck
 * preview paints from the public snapshot with a stale marker while it
 * revalidates live.
 */
const route = adoptRoute();
let token = segmentOf(route.path, '/cards/shared/') ?? '';
try {
  token = decodeURIComponent(token);
} catch {
  // A malformed escape is the token the address carried; the server refuses it.
}

mountDocument(<CardsSharedDocument token={token} />, '/cards/shared/[token]');
