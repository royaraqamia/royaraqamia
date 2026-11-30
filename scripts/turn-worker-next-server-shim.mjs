// The runner has no request to attach `after()` to, and Next 16 has no Node ESM
// export map for `next/server`. Keep the same fire-and-forget semantics that
// `backend/config/after.ts` already falls back to outside a request scope.
export function after(fn) {
  void Promise.resolve().then(fn);
}
