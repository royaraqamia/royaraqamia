import { describe, it, expect } from 'vitest';
import {
  FILTERED,
  MAX_EVENT_CHARS,
  isSensitiveKey,
  scrubTelemetryEvent,
} from '@/backend/shared/sentry-scrubber';

describe('isSensitiveKey', () => {
  it.each([
    'code',
    'student',
    'student_name',
    'studentName',
    'STUDENT-NAME',
    'email',
    'recipient_email',
    'ip',
    'ip_address',
    'x-forwarded-for',
    'authorization',
    'cookie',
    'cookies',
    'gen_ai.input.messages',
    'password',
    'phone',
    'secret',
    'token',
    // Greedy on purpose: `code` is not a word this sink can safely keep in any
    // position, so `statusCode` goes too. Triage keeps the message and level.
    'statusCode',
    'http.status_code',
  ])('filters %s', (key) => {
    expect(isSensitiveKey(key)).toBe(true);
  });

  it.each(['source', 'message', 'cursor', 'bucketObjects', 'scanned', 'door', 'level'])(
    'keeps %s',
    (key) => {
      expect(isSensitiveKey(key)).toBe(false);
    }
  );
});

describe('scrubTelemetryEvent', () => {
  it('replaces a caller-supplied certificate code and student name in extra', () => {
    const event = {
      extra: {
        code: 'COMP-2026-A1B2C3D4',
        student: 'أحمد',
        ip: '1.2.3.4',
        source: 'verifyCertificateByCode',
      },
    };

    const scrubbed = scrubTelemetryEvent(event);

    expect(scrubbed?.extra).toEqual({
      code: FILTERED,
      student: FILTERED,
      ip: FILTERED,
      source: 'verifyCertificateByCode',
    });
    expect(JSON.stringify(scrubbed)).not.toContain('COMP-2026-A1B2C3D4');
    expect(JSON.stringify(scrubbed)).not.toContain('أحمد');
    expect(JSON.stringify(scrubbed)).not.toContain('1.2.3.4');
  });

  it('leaves the event it was handed untouched', () => {
    const event = { extra: { code: 'COMP-2026-A1B2C3D4' } };

    scrubTelemetryEvent(event);

    expect(event.extra.code).toBe('COMP-2026-A1B2C3D4');
  });

  it('walks nested records, contexts, tags and breadcrumbs', () => {
    const event = {
      extra: { member: { email: 'student@example.com', studentName: 'أحمد' } },
      tags: { 'certificate.outcome': 'verified', 'visitor.ip': '1.2.3.4' },
      contexts: { certificate: { code: 'COMP-2026-A1B2C3D4', course: 'برمجة' } },
      user: { id: 'u-1', email: 'student@example.com', ip_address: '1.2.3.4' },
      breadcrumbs: [
        { data: { code: 'COMP-2026-A1B2C3D4', step: 'verify' } },
        { data: { student_name: 'أحمد' } },
      ],
      request: {
        headers: {
          authorization: 'Bearer secret',
          cookie: 'sb=token',
          'x-forwarded-for': '1.2.3.4',
          'user-agent': 'node',
        },
      },
    };

    const scrubbed = scrubTelemetryEvent(event);
    const serialised = JSON.stringify(scrubbed);

    expect(serialised).not.toContain('COMP-2026-A1B2C3D4');
    expect(serialised).not.toContain('student@example.com');
    expect(serialised).not.toContain('أحمد');
    expect(serialised).not.toContain('1.2.3.4');
    expect(serialised).not.toContain('Bearer secret');
    expect(serialised).not.toContain('sb=token');
    // The fields a reader needs for triage survive.
    expect(scrubbed?.extra).toEqual({ member: { email: FILTERED, studentName: FILTERED } });
    expect(scrubbed?.contexts?.['certificate']?.course).toBe('برمجة');
    expect(scrubbed?.user).toEqual({ id: 'u-1', email: FILTERED, ip_address: FILTERED });
    expect(scrubbed?.request?.headers?.['user-agent']).toBe('node');
  });

  it('drops an event too large to have been inspected', () => {
    const oversized = {
      extra: {
        note: 'x'.repeat(MAX_EVENT_CHARS),
        source: 'verifyCertificateByCode',
      },
    };

    expect(scrubTelemetryEvent(oversized)).toBeNull();
  });

  it('keeps an ordinary event', () => {
    const event = {
      message: 'Certificate not found',
      level: 'info',
      extra: { source: 'verifyCertificateByCode' },
      tags: { 'certificate.outcome': 'not-found' },
    };

    expect(scrubTelemetryEvent(event)).toEqual(event);
  });
});
