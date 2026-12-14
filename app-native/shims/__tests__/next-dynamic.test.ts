import { describe, expect, it } from 'vitest';

import { asModule } from '../next-dynamic';

/**
 * Next's `dynamic` accepts a picked component as well as a module with a default
 * (#2506). `lazy` reads `.default`, so the shim has to normalize both before it
 * hands the loader over; passing a function straight through is the
 * `Element type is invalid … got: undefined` crash a phase-4 document hit.
 */
describe('next/dynamic shim loader shape', () => {
  it('wraps a picked component as the default lazy reads', () => {
    function Picked() {
      return null;
    }

    expect(asModule(Picked)).toEqual({ default: Picked });
  });

  it('passes a module with a default through unchanged', () => {
    function Default() {
      return null;
    }
    const module = { default: Default };

    expect(asModule(module)).toBe(module);
  });
});
