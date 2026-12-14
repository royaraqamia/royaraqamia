import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/scan/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { ScanDocument } from './app';

/**
 * /scan (#2505): the decoder runs on the device.
 */
adoptRoute();

mountDocument(<ScanDocument />, '/scan');
