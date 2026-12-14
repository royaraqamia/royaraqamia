import '../../fonts.css';
import '@/app/global.css';
import '@/app/toast.css';
import '@/app/auth/app.css';

import { mountDocument } from '../../document';
import { adoptRoute } from '../../route';

import { LoginDocument } from './app';

const route = adoptRoute();

if (route.path === '/auth/login') {
  mountDocument(<LoginDocument />, '/auth/login');
}
