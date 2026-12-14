import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/notes/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { NotesDocument } from './app';

/**
 * /notes (#2505): the notebook, painted from the Local Store.
 */
adoptRoute();

mountDocument(<NotesDocument />, '/notes');
