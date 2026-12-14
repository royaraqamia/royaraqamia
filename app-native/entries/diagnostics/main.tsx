import { createRoot } from 'react-dom/client';
import { DiagnosticsScreen } from './screen';

/**
 * The app target's first document (#2503, phase 1): the diagnostics screen.
 *
 * No `StrictMode`: its double-invoked effects would count one launch's cache
 * paints twice, and this document is the instrument the device gates read.
 */
const container = document.getElementById('root');
if (container) createRoot(container).render(<DiagnosticsScreen />);
