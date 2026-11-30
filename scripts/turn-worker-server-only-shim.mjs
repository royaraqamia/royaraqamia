// `server-only` is a Next bundler marker, not a runtime package: the image has
// no `node_modules/server-only`. The runner is a server process by construction,
// so the marker is a no-op here and esbuild aliases it to this empty module.
export {};
