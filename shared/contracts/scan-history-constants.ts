/** The scan-history contract's values, apart from its schemas. */

import { contactName, type ScanClassification, type ScanResultKind } from './scan';
import type { ScanHistoryRecord } from './scan-history';

/** The kinds a row can hold: the Scanner's own vocabulary, not a second one. */
export const SCAN_HISTORY_KINDS = [
  'link',
  'email',
  'phone',
  'sms',
  'wifi',
  'contact',
  'location',
  'otp',
  'text',
] as const satisfies readonly ScanResultKind[];

/** How many distinct codes one member keeps (ADR-0205, decision 4). */
export const SCAN_HISTORY_LIMIT = 200;

/** How long a row lives, counted from the last time the code was read. */
export const SCAN_HISTORY_RETENTION_DAYS = 90;

/** The longest label the route accepts, and the longest it stores. */
export const SCAN_HISTORY_LABEL_MAX = 120;

/**
 * The summary a decoded payload leaves, computed on the device.
 *
 * Pure and total: every kind answers a row, and the caller never has to decide
 * what is safe to send. A hostile payload's text can reach `label` (a Wi-Fi SSID,
 * a vCard name) — the screen renders it as text, never as HTML, exactly as the
 * result card already does.
 */
export function scanHistoryRecord(
  classification: ScanClassification,
  format: string
): ScanHistoryRecord {
  return {
    kind: classification.kind,
    format: normalizeFormat(format),
    label: labelFor(classification),
  };
}

/** The detector's name, folded: `QR_CODE` and `qr_code` are one format. */
export function normalizeFormat(format: string): string {
  const folded = format
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return folded.length > 0 ? folded : 'unknown';
}

function labelFor(classification: ScanClassification): string | null {
  switch (classification.kind) {
    case 'link':
      return clean(classification.host);
    case 'email':
      return clean(domainOf(classification.value));
    case 'phone':
    case 'sms':
      return maskedNumber(classification.value);
    case 'wifi':
      return clean(classification.wifi?.ssid);
    case 'contact':
      return clean(contactName(classification.value));
    case 'otp':
      // The issuer names the service; the path label often carries the account.
      return clean(classification.otp?.issuer);
    case 'location':
    case 'text':
      return null;
  }
}

/** The domain of a `mailto:` payload, without the person. */
function domainOf(value: string): string | null {
  const withoutQuery = value.split('?')[0] ?? '';
  const at = withoutQuery.lastIndexOf('@');
  return at > 0 ? withoutQuery.slice(at + 1) : null;
}

/** `+963 999 123 456` -> `••• 456`: enough to recognise, not enough to call. */
function maskedNumber(value: string): string | null {
  const withoutScheme = value.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:/, '');
  const numberPart = (withoutScheme.split(/[?;]/)[0] ?? '').split(':')[0] ?? '';
  const digits = numberPart.replace(/\D/g, '');
  return digits.length >= 3 ? `••• ${digits.slice(-3)}` : null;
}

/**
 * One line of printable text: control characters folded to spaces, runs
 * collapsed, and the whole thing inside the column's bound.
 */
function clean(value: string | null | undefined): string | null {
  if (!value) return null;
  const folded = value
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (folded.length === 0) return null;
  return folded.length > SCAN_HISTORY_LABEL_MAX
    ? folded.slice(0, SCAN_HISTORY_LABEL_MAX).trim()
    : folded;
}
