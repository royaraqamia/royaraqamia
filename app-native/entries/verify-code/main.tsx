import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/verify/app.css';

import { mountDocument } from '../../document';
import { adoptRoute, segmentOf } from '../../route';

import { VerifyCodeDocument } from './app';

/**
 * `/verify/[code]` (#2510): the certificate link a QR code points at. The
 * document is only the shell; the verdict is asked live on every mount and is
 * never stored, because a cached "valid" outlives a revocation.
 */
const route = adoptRoute();
const code = (segmentOf(route.path, '/verify/') ?? '').trim().toUpperCase();

mountDocument(<VerifyCodeDocument code={code} />, '/verify/[code]');
