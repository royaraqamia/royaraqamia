import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/cards/app.css';

import { mountDocument } from '../../document';
import { adoptRoute, segmentOf } from '../../route';

import { CardsDeckDocument } from './app';

/**
 * '/cards/[deckId]' (#2505): the document serves every deck, so the
 * deck id comes from the address the shell handed it (route.ts).
 */
const route = adoptRoute();
const deckId = segmentOf(route.path, '/cards/') ?? '';

mountDocument(<CardsDeckDocument deckId={deckId} />, '/cards/[deckId]');
