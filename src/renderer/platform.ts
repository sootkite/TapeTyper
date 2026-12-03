// SPDX-License-Identifier: GPL-3.0-or-later
// The few places where the page behaves differently on macOS and Linux (2026-11-29). TapeTyper is
// built and tested on Windows; these keep the other two usable from source. Read from the user
// agent, so the page needs no extra call to the main process.

export type Os = 'windows' | 'mac' | 'linux';

/** Electron's user agent names the system: "Windows NT", "Macintosh", "X11; Linux". */
export function osFrom(userAgent: string): Os {
  if (/Macintosh|Mac OS X/.test(userAgent)) return 'mac';
  if (/Linux|X11|CrOS/.test(userAgent) && !/Windows/.test(userAgent)) return 'linux';
  return 'windows';
}

export const OS: Os = osFrom(typeof navigator === 'undefined' ? '' : navigator.userAgent);

/**
 * The shortcut key: Ctrl, and Cmd on macOS (where Ctrl is not the shortcut key). Only that one
 * held, so Ctrl+Cmd shortcuts of the system are left alone.
 */
export function isShortcutKey(e: { ctrlKey: boolean; metaKey: boolean }, os: Os = OS): boolean {
  return os === 'mac' ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}
