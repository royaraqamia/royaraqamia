/**
 * Native app surfaces that are deliberately not assistant surfaces (ADR-0181,
 * ADR-0297).
 *
 * Route surfaces are covered by `screen-context-silence.ts`. This list is for
 * the Android surfaces outside the bundled web shell whose entry point is a
 * native Activity with no React tree, no Capacitor session and no floating
 * panel. Each row names the Activity source that proves the surface exists and
 * why it stays assistant-free.
 */
export interface NativeAssistantSilentSurface {
  /** Why the surface draws no assistant door and publishes no screen context. */
  reason: string;
  /** The Android entry point that owns the surface, relative to the repo root. */
  source: string;
}

export const NATIVE_ASSISTANT_SILENT_SURFACES: Readonly<
  Record<string, NativeAssistantSilentSurface>
> = {
  'file-viewer': {
    reason:
      'The Android FileViewerActivity is an OS component outside the bundled web shell: it runs its own isolated renderers with no Capacitor or app session, so it draws no assistant panel and publishes no screen context. Asking نور about a file starts from the shell’s attachment flow instead.',
    source: 'android/app/src/main/kotlin/com/royaraqamia/app/viewer/FileViewerActivity.kt',
  },
};
