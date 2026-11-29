import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';

/**
 * The bot gate belongs to the AuthService method that sends an email, not to
 * the page that calls it (#2027). Turnstile tokens are single-use, so each
 * email-sending method must verify its own token before it reaches emailClient.
 * This contract enumerates those methods from the source so a new one cannot
 * be added without the check: the test, not review, keeps the next form gated.
 */

const SERVICE_FILE = 'backend/services/auth/auth-service.ts';

/**
 * Private helper reached only from `signup`, which has already verified the
 * token. Verifying again here would consume an already-used Turnstile token
 * and break real sign-ups, so it is exempt from the per-method check.
 */
const GATED_HELPER_EXEMPTIONS = new Set(['notifyAccountExists']);

/** Guard against a vacuous pass if the source scan ever stops finding methods. */
const EXPECTED_GATED_METHODS = ['signup', 'login', 'resendOtp', 'resetPassword'];

interface ServiceMethod {
  name: string;
  signature: string;
  body: string;
}

function matchingBrace(source: string, open: number, openChar: string, closeChar: string): number {
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === openChar) depth += 1;
    if (source[i] === closeChar) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  throw new Error(`Unbalanced ${openChar}${closeChar} in ${SERVICE_FILE}`);
}

/** Strip prose so the scan judges code, not comments that name these calls. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('//'))
    .join('\n');
}

/** Top-level class methods, with the parameter list kept in the signature. */
function listMethods(source: string): ServiceMethod[] {
  const methods: ServiceMethod[] = [];
  const pattern = /^ {2}(?:private\s+)?async\s+([A-Za-z0-9_]+)\s*\(/gm;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(source))) {
    const openParen = match.index + match[0].length - 1;
    const closeParen = matchingBrace(source, openParen, '(', ')');
    const openBrace = source.indexOf('{', closeParen);
    const closeBrace = matchingBrace(source, openBrace, '{', '}');

    methods.push({
      name: match[1] ?? '',
      signature: source.slice(match.index, openBrace),
      body: source.slice(openBrace + 1, closeBrace),
    });
    pattern.lastIndex = closeBrace + 1;
  }

  return methods;
}

describe('email-sending auth methods are Turnstile-gated', () => {
  const source = readFileSync(resolve(process.cwd(), SERVICE_FILE), 'utf8');
  const emailSenders = listMethods(source).filter((method) =>
    /this\.emailClient\./.test(stripComments(method.body))
  );

  it('discovers the email-sending methods the guard is meant to cover', () => {
    const names = emailSenders.map((method) => method.name);
    for (const name of EXPECTED_GATED_METHODS) {
      expect(names, SERVICE_FILE).toContain(name);
    }
  });

  for (const method of emailSenders) {
    const exempt = GATED_HELPER_EXEMPTIONS.has(method.name);
    it(
      exempt
        ? `${method.name} is an exempt helper of an already-gated method`
        : `${method.name} verifies its token before it can send mail`,
      () => {
        if (exempt) return;

        const body = stripComments(method.body);
        const label = `${SERVICE_FILE}:${method.name}`;
        expect(body, label).toContain('this.verifyTurnstile(');
        expect(method.signature, label).toContain('turnstileToken: string');

        const verifiedAt = body.indexOf('this.verifyTurnstile(');
        const sentAt = body.indexOf('this.emailClient.');
        expect(verifiedAt, label).toBeLessThan(sentAt);
      }
    );
  }
});
