'use client';

import { useCallback, useEffect, useState } from 'react';
import { Keyboard } from 'lucide-react';

import {
  keyboardBridgeAvailable,
  keyboardEnabled,
  keyboardIsDefault,
  KEYBOARD_STATE_EVENT,
  openKeyboardPicker,
  openKeyboardSettings,
} from '@/frontend/shared/keyboard';

import { rowClasses } from './row-classes';
import { Switch } from '@/frontend/ui/primitives/switch';

const KEYBOARD_LABEL = 'لوحة مفاتيح رؤيَة رقَميَّة';

/**
 * The account's one keyboard row (ADR-0219).
 *
 * Android alone can enable or choose an IME, so the switch never claims to flip
 * a local setting: it opens the system control and shows the answer Android
 * gives back. The knob is the site's own Switch, the one the notification row
 * uses, so there is no second drawing of the same control to drift.
 */
export function KeyboardSection() {
  const [isDefault, setIsDefault] = useState<boolean | null>(null);

  const refresh = useCallback(() => {
    setIsDefault(keyboardIsDefault());
  }, []);

  useEffect(() => {
    if (!keyboardBridgeAvailable()) return;
    refresh();
    // The system settings and the IME picker are separate Android activities:
    // the answer they leave behind is readable only after the document is
    // visible again. The shell also announces its own resume.
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', refresh);
    window.addEventListener(KEYBOARD_STATE_EVENT, refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', refresh);
      window.removeEventListener(KEYBOARD_STATE_EVENT, refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [refresh]);

  if (isDefault === null) return null;

  return (
    <div className={rowClasses}>
      <span className="flex min-w-0 items-center gap-2.5">
        <Keyboard className="w-4 h-4 shrink-0 text-primary" aria-hidden="true" />
        <span className="block truncate">{KEYBOARD_LABEL}</span>
      </span>
      <Switch
        checked={isDefault}
        label={KEYBOARD_LABEL}
        onChange={() => {
          if (keyboardEnabled()) openKeyboardPicker();
          else openKeyboardSettings();
        }}
      />
    </div>
  );
}
