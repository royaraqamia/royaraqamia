import '../../fonts.css';
import '../../quran-fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/quran/app.css';
import '@/app/quran/quran.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { QuranDocument } from './app';

/**
 * `/quran` (#2505): the index, with the reader's two faces declared beside the
 * site's route stylesheets (app-native/quran-fonts.css).
 */
adoptRoute();

mountDocument(<QuranDocument />, '/quran');
