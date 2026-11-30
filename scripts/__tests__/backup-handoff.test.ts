import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('backup to drill handoff (#1700)', () => {
  const backup = read('.github/workflows/database-backup.yml');
  const drill = read('.github/workflows/database-restore-drill.yml');

  it('publishes the verified manifest as an artifact, not a repository variable', () => {
    expect(backup).toContain('uses: actions/upload-artifact@');
    expect(backup).toContain('name: database-backup-manifest');
    expect(backup).toContain('path: dump/manifest.json');
    expect(backup).not.toContain('gh variable set');
    expect(backup).not.toContain('LATEST_DB_BACKUP');
  });

  it('reads the newest successful backup artifact with an actions: read token', () => {
    expect(drill).toContain('actions: read');
    expect(drill).toContain('gh run list --workflow database-backup.yml --status success');
    expect(drill).toContain('-n database-backup-manifest');
    expect(drill).toContain("jq -r '.archive'");
    expect(drill).not.toContain('LATEST_DB_BACKUP');
  });
});
