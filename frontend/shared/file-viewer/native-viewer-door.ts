import type { FileViewerItem } from '@/shared/contracts/file-viewer';

interface CapacitorBridge {
  isNativePlatform?: () => boolean;
  Plugins?: Record<string, unknown>;
}

/**
 * The tiny door-time check a route can import without pulling the capability
 * table or the bridge helper into its first-load bundle. A browser has no
 * Capacitor FileViewer plugin and keeps its synchronous React door; only the
 * shell loads the lazy native-viewer chunk and calls the plugin.
 */
export function hasNativeFileViewer(): boolean {
  if (typeof globalThis === 'undefined') return false;
  const bridge = (globalThis as { Capacitor?: CapacitorBridge }).Capacitor;
  if (!bridge) return false;
  try {
    if (typeof bridge.isNativePlatform === 'function' && bridge.isNativePlatform() !== true) {
      return false;
    }
  } catch {
    return false;
  }
  const plugin = bridge.Plugins?.FileViewer;
  return typeof plugin === 'object' && plugin !== null;
}

export async function tryOpenInNativeViewer(item: FileViewerItem): Promise<boolean> {
  if (!hasNativeFileViewer()) return false;
  try {
    const module = await import('./native-viewer');
    return await module.openInNativeFileViewer(item);
  } catch {
    return false;
  }
}
