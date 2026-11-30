import { describe, expect, it } from 'vitest';

import {
  AGENT_AUDIT_PRODUCTS,
  agentAuditAnswer,
  agentAuditAppGone,
  agentAuditCause,
  agentAuditSentence,
} from '@/shared/contracts/agent-action-audit';

describe('the audit projection', () => {
  it('distinguishes a grant from a tap, and a refusal from a proposal', () => {
    expect(agentAuditCause('applied', 'grant-1')).toBe('grant');
    expect(agentAuditCause('applied', null)).toBe('tap');
    expect(agentAuditCause('failed', 'grant-1')).toBe('grant');
    expect(agentAuditCause('rejected', null)).toBe('refused');
    expect(agentAuditCause('proposed', null)).toBe('proposed');
  });

  it('never renders a raw tool result that could hold a credential', () => {
    const secret = { result: { token: 'credential-123', nested: { key: 'secret' } } };
    expect(agentAuditAnswer('applied', secret)).toBe('تم التنفيذ.');
    expect(agentAuditAnswer('applied', secret)).not.toContain('credential-123');
    expect(agentAuditAnswer('applied', { confirmation: 'تم تسجيل المصروف' })).toBe(
      'تم تسجيل المصروف'
    );
    expect(agentAuditAnswer('failed', { error: 'رفض الخطة' })).toBe('رفض الخطة');
    expect(agentAuditAnswer('failed', {})).toBe('لم ينجح الإجراء.');
    expect(agentAuditAnswer('proposed', { error: 'no' })).toBe('');
    expect(agentAuditAnswer('undone', {})).toBe('تم التراجع عن التأثير.');
  });

  it('bounds an answer and flattens its whitespace', () => {
    const long = 'x'.repeat(300);
    expect(agentAuditAnswer('applied', { confirmation: `  ${long}  ` })).toHaveLength(160);
    expect(agentAuditAnswer('applied', { confirmation: 'تم   التنفيذ' })).toBe('تم التنفيذ');
  });

  it('names a remote app only when one was resolved', () => {
    const tool = 'app:conn-1:send_message';
    const sentence = agentAuditSentence(tool, { body: 'مرحبا' }, 'مساحتي');
    expect(sentence).toContain('مساحتي');
    expect(agentAuditAppGone(tool, 'مساحتي')).toBe(false);
    expect(agentAuditAppGone(tool, null)).toBe(true);
    expect(agentAuditAppGone('record_expense', null)).toBe(false);
    // A gone app still draws the tool it ran, not an empty row.
    expect(agentAuditSentence(tool, { body: 'مرحبا' }, null)).toContain('send message');
  });

  it('keeps one shared product list for the page and the app', () => {
    expect(new Set(AGENT_AUDIT_PRODUCTS).size).toBe(AGENT_AUDIT_PRODUCTS.length);
    expect(AGENT_AUDIT_PRODUCTS[0]).toBe('all');
    expect(AGENT_AUDIT_PRODUCTS).toContain('assistant');
    expect(AGENT_AUDIT_PRODUCTS).toContain('mcp-store');
  });
});
