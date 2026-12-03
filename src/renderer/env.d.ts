// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference types="vite/client" />
import type { TapeTyperApi } from '../shared/api.ts';

declare global {
  interface Window {
    tapetyper: TapeTyperApi;
  }
}
