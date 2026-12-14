import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/athkar/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { AthkarEveningDocument } from './app';

/**
 * /athkar/evening (#2505): the evening sitting, a route of its own (ADR-0147).
 */
adoptRoute();

mountDocument(<AthkarEveningDocument />, '/athkar/evening');
