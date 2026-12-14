import '../../fonts.css';
import '../../quran-fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/quran/app.css';
import '@/app/quran/quran.css';

import { mountDocument } from '../../document';
import { adoptRoute, segmentOf } from '../../route';

import { QuranPageDocument } from './app';

/**
 * `/quran/page/[page]` (#2505): one document for all 604 pages, so the number
 * comes from the address the shell handed it (`route.ts`).
 */
const route = adoptRoute();
const segment = segmentOf(route.path, '/quran/page/');
const number = segment !== null && /^[0-9]+$/.test(segment) ? Number(segment) : null;

mountDocument(<QuranPageDocument number={number} />, '/quran/page/[page]');
