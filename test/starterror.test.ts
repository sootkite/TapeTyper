// SPDX-License-Identifier: GPL-3.0-or-later
// The panel shown when the window cannot start (v0.36.2): what it says about the error.

import { describe, expect, it } from 'vitest';
import { START_ERROR_TEXT, START_ERROR_TITLE, startErrorDetail } from '../src/renderer/starterror.ts';

describe('start error', () => {
  it('names the error, then a few lines of where it happened', () => {
    const err = new Error('could not read the fonts');
    const lines = startErrorDetail(err).split('\n');
    expect(lines[0]).toBe('could not read the fonts');
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.length).toBeLessThanOrEqual(6);
  });

  it('copes with errors that are not Error objects', () => {
    expect(startErrorDetail('plain text')).toBe('plain text');
    expect(startErrorDetail({})).toBe('Unknown error');
    expect(startErrorDetail(undefined)).toBe('undefined');
  });

  it('tells the user that nothing was changed and what to do', () => {
    expect(START_ERROR_TITLE).toBe('TapeTyper could not start.');
    expect(START_ERROR_TEXT).toMatch(/lists are unchanged.*start it again/);
  });
});
