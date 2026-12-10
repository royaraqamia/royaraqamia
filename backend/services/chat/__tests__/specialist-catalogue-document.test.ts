import { gzipSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { catalogueSpecialists } from '@/backend/services/chat/specialist-catalogue-document';
import { specialistAppName } from '@/backend/services/chat/specialist-app-registry';
import { TEAM_DIVISIONS, TEAM_GITHUB_APP_ID, TEAM_GITHUB_APP_NAME } from '@/shared/contracts/team';

/**
 * The catalogue document's contract (#2328).
 *
 * The document is the hub's whole roster now, emitted at build time and cached
 * forever, so two properties matter more than any other: it carries no
 * per-member field (or it could not be cached at all), and its size is a
 * recorded number rather than a hope. The ceilings are the committed figure the
 * issue asked for: a wave that grows the document must move them on purpose.
 */
const RAW_CEILING_BYTES = 60 * 1024;
const GZIP_CEILING_BYTES = 12 * 1024;

describe('the catalogue document', () => {
  const specialists = catalogueSpecialists();

  it('ships every picker entry, once', () => {
    expect(specialists.length).toBe(215);
    expect(new Set(specialists.map((entry) => entry.key)).size).toBe(specialists.length);
  });

  it('carries no per-member field', () => {
    for (const entry of specialists) {
      for (const app of entry.requiredApps) {
        expect(Object.keys(app).sort()).toEqual(['id', 'name']);
      }
      expect(entry).not.toHaveProperty('connected');
      expect(entry).not.toHaveProperty('body');
      expect(entry).not.toHaveProperty('tools');
    }
  });

  it('names each required app the way the card draws it', () => {
    for (const entry of specialists) {
      for (const app of entry.requiredApps) {
        const expected =
          app.id === TEAM_GITHUB_APP_ID ? TEAM_GITHUB_APP_NAME : specialistAppName(app.id);
        expect(app.name).toBe(expected);
        expect(app.id.trim()).not.toBe('');
      }
    }
  });

  it('groups every entry under a division the hub can label', () => {
    const divisions = new Set<string>(TEAM_DIVISIONS);
    for (const entry of specialists) {
      expect(divisions.has(entry.division)).toBe(true);
      expect(entry.nameAr.trim()).not.toBe('');
      expect(entry.roleAr.trim()).not.toBe('');
    }
  });

  it('stays under its recorded size', () => {
    const body = Buffer.from(JSON.stringify(specialists));
    expect(body.byteLength).toBeLessThanOrEqual(RAW_CEILING_BYTES);
    expect(gzipSync(body).byteLength).toBeLessThanOrEqual(GZIP_CEILING_BYTES);
  });
});
