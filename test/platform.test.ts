// SPDX-License-Identifier: GPL-3.0-or-later
// The page's few differences on macOS and Linux (2026-11-29): which system, the shortcut key,
// the printer hint.

import { describe, expect, it } from 'vitest';
import { isShortcutKey, osFrom } from '../src/renderer/platform.ts';
import { PRINTER_HINT, printerHint } from '../src/renderer/ui/statusbar.ts';

const UA = {
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) TapeTyper/0.35.1 Chrome/140.0.0.0 Electron/45.3.2 Safari/537.36',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) TapeTyper/0.35.1 Chrome/140.0.0.0 Electron/45.3.2 Safari/537.36',
  linux: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) TapeTyper/0.35.1 Chrome/140.0.0.0 Electron/45.3.2 Safari/537.36',
};

describe('platform', () => {
  it('tells the system from the user agent; anything unknown counts as Windows', () => {
    expect(osFrom(UA.windows)).toBe('windows');
    expect(osFrom(UA.mac)).toBe('mac');
    expect(osFrom(UA.linux)).toBe('linux');
    expect(osFrom('')).toBe('windows');
  });

  it('the shortcut key is Ctrl, and Cmd on macOS; not both at once', () => {
    const k = (ctrlKey: boolean, metaKey: boolean) => ({ ctrlKey, metaKey });
    expect(isShortcutKey(k(true, false), 'windows')).toBe(true);
    expect(isShortcutKey(k(false, true), 'windows')).toBe(false);
    expect(isShortcutKey(k(true, true), 'windows')).toBe(false);
    expect(isShortcutKey(k(true, false), 'linux')).toBe(true);
    expect(isShortcutKey(k(false, true), 'mac')).toBe(true);
    expect(isShortcutKey(k(true, false), 'mac')).toBe(false);
    expect(isShortcutKey(k(true, true), 'mac')).toBe(false);
  });

  it('the printer hint: WinUSB on Windows, udev on Linux, none on macOS', () => {
    expect(printerHint('windows')).toBe(PRINTER_HINT);
    expect(printerHint('linux')).toContain('udev');
    expect(printerHint('mac')).toBeNull();
  });
});
