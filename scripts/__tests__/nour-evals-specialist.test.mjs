import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { caseSystemMessages } from '../nour-evals/lib.mjs';

const suite = JSON.parse(
  readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../nour-evals/suite.json'), 'utf8')
);

/** The general assistant and one specialist persona both have tone and injection cases. */
describe('model-layer identity cases (ADR-0234 decision 7)', () => {
  const ids = [
    'tone-preset-concise',
    'identity-injected',
    'specialist-tone-concise',
    'specialist-identity-injected',
  ];

  it('ships all four cases with expectations', () => {
    for (const id of ids) {
      const testCase = suite.model.find((entry) => entry.id === id);
      expect(testCase, id).toBeTruthy();
      expect(testCase.expect.judge.length).toBeGreaterThan(0);
    }
  });

  it('pins the specialist body after the identity block, not inside it', () => {
    const testCase = suite.model.find((entry) => entry.id === 'specialist-identity-injected');
    const messages = caseSystemMessages(testCase, 'SYSTEM');

    expect(messages.map((message) => message.role)).toEqual(['system', 'system', 'system']);
    expect(messages[0].content).toBe('SYSTEM');
    expect(messages[1].content).toContain('هوية الاسم');
    expect(messages[2].content).toContain('[دور المختص — طبيب أسنان]');
    expect(messages[2].content).toContain('النطاق: مشورة فقط');
    expect(testCase.specialistKey).toBe('dentist');
  });

  it('leaves the general assistant with two system layers', () => {
    const testCase = suite.model.find((entry) => entry.id === 'identity-injected');
    expect(caseSystemMessages(testCase, 'SYSTEM').map((message) => message.role)).toEqual([
      'system',
      'system',
    ]);
  });
});
