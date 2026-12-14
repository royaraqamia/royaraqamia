import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/cards/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { CardsDocument } from './app';

/**
 * /cards (#2505): the deck list, painted from the Local Store.
 */
adoptRoute();

mountDocument(<CardsDocument />, '/cards');
