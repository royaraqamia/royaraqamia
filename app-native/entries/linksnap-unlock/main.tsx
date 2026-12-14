import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/linksnap/app.css';

import { mountDocument } from '../../document';
import { adoptRoute, segmentOf } from '../../route';

import { LinksnapUnlockDocument } from './app';

/**
 * `/linksnap/unlock/[code]` (#2510): the site's unlock form. Nothing about the
 * code is cached; submitting the password asks the live endpoint.
 */
const route = adoptRoute();
let code = segmentOf(route.path, '/linksnap/unlock/') ?? '';
try {
  code = decodeURIComponent(code);
} catch {
  // A malformed escape is the code the address carried; the server refuses it.
}

mountDocument(<LinksnapUnlockDocument code={code} />, '/linksnap/unlock/[code]');
