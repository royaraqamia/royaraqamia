import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { NATIVE_ASSISTANT_SILENT_SURFACES } from '@/shared/contracts/native-assistant-silence';

/**
 * Native surfaces outside the shell are recorded as no-assistant decisions
 * (ADR-0181, ADR-0297). The Android file viewer is the first: its entry point is
 * a native Activity with no React tree, so it draws no panel and publishes no
 * screen context.
 */
describe('native surfaces without the assistant', () => {
  it('records the Android file viewer with a reason and its Activity source', () => {
    const row = NATIVE_ASSISTANT_SILENT_SURFACES['file-viewer'];
    expect(row).toBeDefined();
    expect(row?.reason.trim()).not.toBe('');
    expect(row?.reason).toContain('FileViewerActivity');

    const source = resolve(process.cwd(), row!.source);
    expect(existsSync(source)).toBe(true);
    const text = readFileSync(source, 'utf8');
    expect(text).toContain('class FileViewerActivity');
    expect(text).not.toContain('AssistantLauncher');
    expect(text).not.toContain('AssistantPanel');
  });

  it('gives every recorded native surface a non-empty reason and an existing source', () => {
    const entries = Object.entries(NATIVE_ASSISTANT_SILENT_SURFACES);
    expect(entries.length).toBeGreaterThan(0);

    for (const [id, row] of entries) {
      expect(row.reason.trim().length, id).toBeGreaterThan(0);
      expect(existsSync(resolve(process.cwd(), row.source)), id).toBe(true);
    }
  });

  it('does not list the same native surface twice', () => {
    const ids = Object.keys(NATIVE_ASSISTANT_SILENT_SURFACES);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
