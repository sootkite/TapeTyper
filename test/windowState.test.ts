// SPDX-License-Identifier: GPL-3.0-or-later
// The window's size and place (v0.37.0): reading the saved state, and where the window opens.

import { describe, expect, it } from 'vitest';
import { placeWindow, readWindowState } from '../src/main/windowState.ts';

const SCREEN = { x: 0, y: 0, width: 1920, height: 1040 };
const RIGHT = { x: 1920, y: 0, width: 1280, height: 984 };
const at = (x: number, y: number, width = 1000, height = 700, maximized = false) => ({ x, y, width, height, maximized });

describe('readWindowState', () => {
  it('keeps whole numbers and a size above 0; maximized only when true', () => {
    expect(readWindowState({ x: -8, y: 20, width: 1000, height: 700, maximized: true })).toEqual(at(-8, 20, 1000, 700, true));
    expect(readWindowState({ x: 1, y: 2, width: 800, height: 500, maximized: 'yes' })).toEqual(at(1, 2, 800, 500, false));
  });

  it('anything else: not used', () => {
    for (const bad of [undefined, null, 'big', [], { x: 1, y: 2, width: 800 }, { x: 1.5, y: 2, width: 800, height: 500 },
      { x: 1, y: 2, width: 0, height: 500 }, { x: 1, y: 2, width: 800, height: -1 }, { x: 1e9, y: 2, width: 800, height: 500 }]) {
      expect(readWindowState(bad)).toBeUndefined();
    }
  });
});

describe('placeWindow', () => {
  it('nothing saved: the default (null)', () => {
    expect(placeWindow(undefined, [SCREEN])).toBeNull();
  });

  it('on a screen: exactly where it was', () => {
    expect(placeWindow(at(300, 120), [SCREEN])).toEqual({ x: 300, y: 120, width: 1000, height: 700 });
    expect(placeWindow(at(2000, 50), [SCREEN, RIGHT])).toEqual({ x: 2000, y: 50, width: 1000, height: 700 });
  });

  it('on a screen that is gone: the default', () => {
    expect(placeWindow(at(2000, 50), [SCREEN])).toBeNull();
    expect(placeWindow(at(-3000, 50), [SCREEN])).toBeNull();
  });

  it('title bar above the screen top or mostly off its side: the default', () => {
    expect(placeWindow(at(300, -200), [SCREEN])).toBeNull();
    expect(placeWindow(at(1850, 100), [SCREEN])).toBeNull();
  });

  it('partly off the screen but grabbable: kept as it was', () => {
    expect(placeWindow(at(-300, 100), [SCREEN])).toEqual({ x: -300, y: 100, width: 1000, height: 700 });
  });

  it('larger than the screen now (a smaller resolution): at most the screen, never below the smallest window', () => {
    expect(placeWindow(at(0, 0, 2500, 1400), [SCREEN])).toEqual({ x: 0, y: 0, width: 1920, height: 1040 });
    expect(placeWindow(at(100, 50, 5000, 3000), [SCREEN])).toEqual({ x: 0, y: 0, width: 1920, height: 1040 });
    expect(placeWindow(at(100, 300, 1000, 1400), [SCREEN])).toEqual({ x: 100, y: 0, width: 1000, height: 1040 });
    expect(placeWindow(at(10, 10, 300, 200), [SCREEN])).toEqual({ x: 10, y: 10, width: 760, height: 400 });
  });

  it('across two screens: the one with more of the title bar', () => {
    expect(placeWindow(at(1700, 100), [SCREEN, RIGHT])).toEqual({ x: 1700, y: 100, width: 1000, height: 700 });
  });
});
