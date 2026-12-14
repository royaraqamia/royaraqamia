/**
 * `next/dynamic` for the app target (#2504).
 *
 * The door draws `HomeAppSurface`, which builds ten boundaries from
 * `home-surface-chunks.ts` to keep the picker's weight off the first frame. Next
 * implements that with its own loader tracking; here it is React's: `lazy` for
 * the module, `Suspense` for the `loading` component a call site already passes.
 *
 * The contract kept is the one the call sites use. Next's `dynamic` accepts
 * both loader shapes in this tree — a module with a default export
 * (`import('./x')`) and a picked component
 * (`import('./x').then((mod) => mod.X)`) — so the shim normalizes both before
 * handing the loader to `lazy`. A picked component passed straight to `lazy`
 * is the `Element type is invalid … got: undefined` crash (#2506), not a
 * typing detail: `lazy` reads `.default` and finds nothing.
 *
 * `loading` is what paints first, and `ssr: false` is a no-op because there is
 * no server to skip.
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

/** Next's two loader shapes: a module with a default, or the component itself. */
type Loaded<P> = { default: ComponentType<P> } | ComponentType<P>;
type Loader<P> = () => Promise<Loaded<P>>;

export function asModule<P extends object>(loaded: Loaded<P>): { default: ComponentType<P> } {
  return typeof loaded === 'function' ? { default: loaded as ComponentType<P> } : loaded;
}

export default function dynamic<P extends object>(
  loader: Loader<P>,
  options: DynamicOptions = {}
): LazyExoticComponent<ComponentType<P>> {
  const Lazy = lazy(() => loader().then(asModule)) as unknown as LazyExoticComponent<
    ComponentType<P>
  >;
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
