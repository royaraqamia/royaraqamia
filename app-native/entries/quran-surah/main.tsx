import '../../fonts.css';
import '../../quran-fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/quran/app.css';
import '@/app/quran/quran.css';

import { mountDocument } from '../../document';
import { adoptRoute, segmentOf } from '../../route';

import { QuranSurahDocument } from './app';

/**
 * `/quran/[surah]` (#2505): one document for all 114 suras, so the number comes
 * from the address the shell handed it (`route.ts`) — `?__route=/quran/2` on a
 * dynamic pattern, because the pattern itself is not a sura.
 */
const route = adoptRoute();
const segment = segmentOf(route.path, '/quran/');
const number = segment !== null && /^[0-9]+$/.test(segment) ? Number(segment) : null;

mountDocument(<QuranSurahDocument number={number} />, '/quran/[surah]');
