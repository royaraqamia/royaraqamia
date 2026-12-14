/**
 * `next/dynamic` for the app target (#2504).
 *
 * The door draws `HomeAppSurface`, which builds ten boundaries from
 * `home-surface-chunks.ts` to keep the picker's weight off the first frame. Next
 * implements that with its own loader tracking; here it is React's: `lazy` for
 * the module, `Suspense` for the `loading` component a call site already passes.
 *
 * The contract kept is the one the call sites use: the loader answers
 * `{ default }`, `loading` is what paints first, and `ssr: false` is a no-op
 * because there is no server to skip.
 */

import {
  Suspense,
  lazy,
  type ComponentType,
  type LazyExoticComponent,
  type ReactNode,
} from 'react';

export interface DynamicOptions {
  loading?: ComponentType<Record<string, never>>;
  ssr?: boolean;
}

type Loader<P> = () => Promise<{ default: ComponentType<P> }>;

export default function dynamic<P extends object>(
  loader: Loader<P>,
  options: DynamicOptions = {}
): LazyExoticComponent<ComponentType<P>> {
  const Lazy = lazy(loader) as unknown as LazyExoticComponent<ComponentType<P>>;
  const Loading = options.loading;

  function Dynamic(props: P & { children?: ReactNode }) {
    return (
      <Suspense fallback={Loading ? <Loading /> : null}>
        <Lazy {...props} />
      </Suspense>
    );
  }

  return Dynamic as unknown as LazyExoticComponent<ComponentType<P>>;
}
