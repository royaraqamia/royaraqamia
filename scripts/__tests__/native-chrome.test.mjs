import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The bundled documents wear the site's shell chrome (#2512): the top nav,
 * bottom tab bar and secondary back header are root-layout chrome, so a
 * document that drops them leaves the member with no way to reach the account
 * screen or sign in.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const providers = readFileSync(join(ROOT, 'app-native', 'app-providers.tsx'), 'utf8');

describe('the bundled shell chrome', () => {
  it('mounts the top nav, bottom tab bar and back header on every document', () => {
    for (const name of ['Navbar', 'SecondaryHeader', 'BottomTabBar']) {
      expect(providers).toContain(`<${name}`);
      expect(providers).toContain(
        `from '@/frontend/ui/${name === 'Navbar' ? 'Navbar' : `navbar/${name}`}'`
      );
    }
    expect(providers).toContain('<Navbar reserveSpace />');
  });

  it('keeps the route history and return records with the chrome', () => {
    for (const name of ['NavHistoryTracker', 'ViewReturn', 'RouteChangeFocus']) {
      expect(providers).toContain(`<${name}`);
    }
  });

  it('mounts the root layout’s assistant panel, audio bars and presence heartbeat', () => {
    for (const [name, source] of [
      ['AssistantLauncher', '@/frontend/ui/assistant/assistant-launcher'],
      ['ScreenContextPublisher', '@/frontend/ui/ScreenContextPublisher'],
      ['ChatAudioFloat', '@/frontend/ui/chat-audio/chat-audio-bar'],
      ['PWAProvider', '@/frontend/ui/PWAProvider'],
      ['GlobalPlayer', '@/frontend/ui/quran/global-player'],
      ['LastSeenHeartbeat', '@/frontend/ui/presence/last-seen-heartbeat'],
      ['ScrollbarReveal', '@/frontend/ui/ScrollbarReveal'],
    ]) {
      expect(providers).toContain(`from '${source}'`);
      expect(providers).toContain(`<${name}`);
    }
    expect(providers).not.toContain('NativeAssistantLauncher');
  });

  it('ships the public assets the bundled screens fetch directly', () => {
    const build = readFileSync(join(ROOT, 'scripts', 'native-build.mjs'), 'utf8');
    for (const asset of [
      'logo.webp',
      'catalogue.json',
      'catalogue',
      'pdfjs',
      'pdf.worker.min.mjs',
      'zxing_reader.wasm',
    ]) {
      expect(build).toContain(`'${asset}'`);
    }
    for (const script of [
      'sync-zxing-wasm.mjs',
      'copy-pdf-worker.mjs',
      'build-specialist-catalogue.mjs',
    ]) {
      expect(build).toContain(`'${script}'`);
    }
  });
});
