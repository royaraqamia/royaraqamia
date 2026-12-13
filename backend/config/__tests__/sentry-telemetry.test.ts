import { describe, it, expect } from 'vitest';
import { telemetryCollection } from '@/backend/config/sentry-telemetry';
import { scrubTelemetryEvent, MAX_EVENT_CHARS } from '@/backend/shared/sentry-scrubber';

/**
 * The config is the gate (#2452): a field re-enabled here sends member data to
 * the processor, and nothing else in the app would notice. So the switches are
 * asserted, not just documented.
 */
describe('telemetryCollection', () => {
  it('collects no request, user or frame data', () => {
    expect(telemetryCollection.dataCollection).toEqual({
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      stackFrameVariables: false,
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
    });
  });

  it('sends every event through the scrubber', () => {
    expect(telemetryCollection.beforeSend).toBe(scrubTelemetryEvent);

    const scrubbed = telemetryCollection.beforeSend({
      message: 'Certificate verified successfully',
      extra: { code: 'COMP-2026-A1B2C3D4', student: 'أحمد', ip: '1.2.3.4' },
      // A prompt is the assistant's own copy of this problem.
      contexts: { gen_ai: { 'gen_ai.input.messages': 'كيف أحسب الزكاة؟' } },
    });

    expect(scrubbed?.extra).toEqual({
      code: '[filtered]',
      student: '[filtered]',
      ip: '[filtered]',
    });
    expect(JSON.stringify(scrubbed)).not.toContain('COMP-2026-A1B2C3D4');
    expect(JSON.stringify(scrubbed)).not.toContain('أحمد');
    expect(JSON.stringify(scrubbed)).not.toContain('كيف أحسب الزكاة؟');
  });

  it('drops an event too large to inspect', () => {
    const dropped = telemetryCollection.beforeSend({
      extra: { note: 'x'.repeat(MAX_EVENT_CHARS) },
    });

    expect(dropped).toBeNull();
  });
});
