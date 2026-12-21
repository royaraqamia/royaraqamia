import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { FILE_VIEWER_KINDS, fileViewerKind } from '@/shared/contracts/file-viewer';

const NATIVE_KINDS = [
  'IMAGE',
  'TEXT',
  'ENV',
  'PDF',
  'AUDIO',
  'VIDEO',
  'DOCUMENT',
  'OFFICE',
  'APK',
  'UNKNOWN',
] as const;

interface CapabilitiesManifest {
  schemaVersion: number;
  notes: string;
  nativeDoors: boolean;
  limits: {
    urlBytes: number;
    dataUrlChars: number;
    dataBytes: number;
    textBytes: number;
  };
  capabilities: Record<string, { door: boolean; nativeKinds: string[] }>;
  cases: Array<{
    name: string;
    fileName: string;
    mimeType: string;
    headerHex?: string;
    webKind: string;
    nativeKind: string;
  }>;
}

const MANIFEST = JSON.parse(
  readFileSync(resolve(process.cwd(), 'shared/fixtures/file-viewer/capabilities.json'), 'utf8')
) as CapabilitiesManifest;

describe('the shared file-viewer capability table', () => {
  it('names the version, the parity gate and positive limits', () => {
    expect(MANIFEST.schemaVersion).toBe(1);
    expect(MANIFEST.notes.length).toBeGreaterThan(0);
    expect(typeof MANIFEST.nativeDoors).toBe('boolean');
    for (const value of Object.values(MANIFEST.limits)) {
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThan(0);
    }
  });

  it('lists every web kind and valid native capabilities', () => {
    expect(Object.keys(MANIFEST.capabilities).sort()).toEqual([...FILE_VIEWER_KINDS].sort());
    for (const [kind, row] of Object.entries(MANIFEST.capabilities)) {
      expect(typeof row.door, kind).toBe('boolean');
      expect(row.nativeKinds.length, kind).toBeGreaterThan(0);
      for (const nativeKind of row.nativeKinds) {
        expect(NATIVE_KINDS, `${kind} -> ${nativeKind}`).toContain(nativeKind);
      }
    }
  });

  it('pins every fixture case to the web classifier', () => {
    const names = MANIFEST.cases.map((entry) => entry.name);
    expect(new Set(names).size).toBe(names.length);
    expect(MANIFEST.cases.length).toBeGreaterThan(0);
    for (const entry of MANIFEST.cases) {
      expect(FILE_VIEWER_KINDS, entry.name).toContain(entry.webKind);
      expect(NATIVE_KINDS, entry.name).toContain(entry.nativeKind);
      if (entry.headerHex !== undefined) {
        expect(entry.headerHex, entry.name).toMatch(/^[0-9a-fA-F]+$/);
        expect(entry.headerHex.length % 2, entry.name).toBe(0);
      }
      expect(fileViewerKind(entry.mimeType, entry.fileName), entry.name).toBe(entry.webKind);
    }
  });
});
