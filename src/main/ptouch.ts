// SPDX-License-Identifier: GPL-3.0-or-later
// Running the ptouch CLI (plan section 9): locate the exe, run(args) -> {code, stdout, stderr}
// through one queue so calls never overlap, spawn with windowsHide, kill(). No Electron
// imports, so the unit tests can drive it with test/fake-ptouch.js.

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export interface RunResult {
  /** Exit code; null when the process could not start or was killed. */
  code: number | null;
  stdout: string;
  stderr: string;
  /** Ended by kill() (print: stopped after the grace time). */
  killed: boolean;
  /** The process could not be started (e.g. the exe vanished). */
  spawnError?: string;
}

export interface LocateOptions {
  packaged: boolean;
  /** Folder of TapeTyper.exe (packaged). */
  exeDir: string;
  /** Project folder in dev. */
  appDir: string;
  env: NodeJS.ProcessEnv;
  /** Defaults to this system. */
  platform?: NodeJS.Platform;
}

/** The CLI's file name: ptouch.exe on Windows, ptouch on macOS and Linux (2026-11-29). */
export function ptouchName(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? 'ptouch.exe' : 'ptouch';
}

/**
 * ptouch.exe next to TapeTyper.exe when packaged. In dev: PTOUCH_EXE, else the git-ignored
 * `ptouch-rs/ptouch.exe` in the project. Null when the file does not exist. On macOS and Linux
 * the file is `ptouch`.
 */
export function locatePtouch(o: LocateOptions): string | null {
  const name = ptouchName(o.platform);
  const path = o.packaged
    ? join(o.exeDir, name)
    : o.env.PTOUCH_EXE || join(o.appDir, 'ptouch-rs', name);
  return existsSync(path) ? path : null;
}

/**
 * Command prefix for a path: a `.js` file (the fake, dev and tests only) runs under this
 * process's own Node (Electron with ELECTRON_RUN_AS_NODE), everything else directly.
 */
export function commandFor(path: string): string[] {
  return /\.[cm]?js$/i.test(path) ? [process.execPath, path] : [path];
}

/**
 * Windows' taskkill by its full path, never looked up through PATH, where a program of the same
 * name could stand in a folder before System32 (security review 2026-11-22, finding 6).
 */
export function taskkillPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.SystemRoot || env.windir || 'C:\\Windows', 'System32', 'taskkill.exe');
}

export class Ptouch {
  private queue: Promise<unknown> = Promise.resolve();
  private child: ChildProcess | null = null;
  private killRequested = false;

  constructor(
    private readonly prefix: readonly string[],
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {}

  /**
   * Queued: a call starts only after the previous one has ended. `onStderr` gets all stderr
   * so far on every chunk (print watches ptouch's debug log for the end of sending).
   */
  run(args: readonly string[], onStderr?: (stderr: string) => void): Promise<RunResult> {
    const next = this.queue.then(() => this.spawnOne(args, onStderr));
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Ends the running call and anything it started (e.g. ptouch's USBPRINT worker). */
  kill(): boolean {
    const c = this.child;
    if (!c || c.exitCode !== null || c.pid === undefined) return false;
    this.killRequested = true;
    if (process.platform === 'win32') {
      spawn(taskkillPath(this.env), ['/pid', String(c.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
        .on('error', () => c.kill());
    } else {
      c.kill('SIGKILL');
    }
    return true;
  }

  /**
   * The child's environment. ELECTRON_RUN_AS_NODE is set only when the command runs through
   * this process's own Electron (the .js test fake) and removed for ptouch.exe.
   */
  private childEnv(): NodeJS.ProcessEnv {
    const env = { ...this.env };
    if (this.prefix.length > 1 && this.prefix[0] === process.execPath) env.ELECTRON_RUN_AS_NODE = '1';
    else delete env.ELECTRON_RUN_AS_NODE;
    return env;
  }

  private spawnOne(args: readonly string[], onStderr?: (stderr: string) => void): Promise<RunResult> {
    return new Promise((resolve) => {
      const [cmd, ...pre] = this.prefix;
      let stdout = '';
      let stderr = '';
      let settled = false;
      this.killRequested = false;
      const child = spawn(cmd, [...pre, ...args], {
        windowsHide: true,
        env: this.childEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.child = child;
      child.stdout.setEncoding('utf8').on('data', (d: string) => { stdout += d; });
      child.stderr.setEncoding('utf8').on('data', (d: string) => {
        stderr += d;
        onStderr?.(stderr);
      });
      const done = (r: RunResult) => {
        if (settled) return;
        settled = true;
        this.child = null;
        resolve(r);
      };
      child.on('error', (err) => done({ code: null, stdout, stderr, killed: false, spawnError: err.message }));
      child.on('close', (code) => {
        const killed = this.killRequested;
        done({ code: killed ? null : code, stdout, stderr, killed });
      });
    });
  }
}
