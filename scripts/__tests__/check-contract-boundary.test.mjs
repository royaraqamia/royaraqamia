import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT = resolve(process.cwd(), 'scripts', 'check-contract-boundary.mjs');
const dirs = [];

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), 'contract-boundary-'));
  dirs.push(root);
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

function run(root) {
  return spawnSync(process.execPath, [SCRIPT], {
    env: { ...process.env, CONTRACT_BOUNDARY_ROOT: root },
    encoding: 'utf8',
  });
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
});

const CONTRACT = `
import { z } from 'zod';
export const LoginSchema = z.object({ email: z.string() });
export { NATIVE_OAUTH_CALLBACK_URL } from './auth-constants';
`;
const CONSTANTS = `export const NATIVE_OAUTH_CALLBACK_URL = 'royar://auth/callback';\n`;

describe('check-contract-boundary', () => {
  it('fails when a client imports a plain value from a zod-bearing contract', () => {
    const root = fixture({
      'shared/contracts/auth.ts': CONTRACT,
      'shared/contracts/auth-constants.ts': CONSTANTS,
      'frontend/shared/native-shell.ts': `import { NATIVE_OAUTH_CALLBACK_URL } from '@/shared/contracts/auth';
export const X = NATIVE_OAUTH_CALLBACK_URL;
`,
    });
    const result = run(root);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('NATIVE_OAUTH_CALLBACK_URL');
    expect(result.stderr).toContain('auth-constants');
  });

  it('passes when the constant comes from the schema-free sibling', () => {
    const root = fixture({
      'shared/contracts/auth.ts': CONTRACT,
      'shared/contracts/auth-constants.ts': CONSTANTS,
      'frontend/shared/native-shell.ts': `import { NATIVE_OAUTH_CALLBACK_URL } from '@/shared/contracts/auth-constants';
export const X = NATIVE_OAUTH_CALLBACK_URL;
`,
    });
    expect(run(root).status).toBe(0);
  });

  it('allows schemas and type-only imports from the contract', () => {
    const root = fixture({
      'shared/contracts/auth.ts': `${CONTRACT}export type LoginInput = z.infer<typeof LoginSchema>;\n`,
      'shared/contracts/auth-constants.ts': CONSTANTS,
      'frontend/ui/login.ts': `import { LoginSchema } from '@/shared/contracts/auth';
import type { LoginInput } from '@/shared/contracts/auth';
export const run = (value: LoginInput) => LoginSchema.parse(value);
`,
    });
    expect(run(root).status).toBe(0);
  });
});
