// SPDX-License-Identifier: MIT
// ─── Browser Lifecycle Management ──────────────────────────────────────────────
// Force-kill, graceful shutdown, session scratch directories

import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// browser-admission.mjs has no static imports (both of its deps are lazy), so
// this direction cannot close an eval-time cycle.
import { _untrackBrowser } from './browser-admission.mjs';

/**
 * Force-close a Playwright browser with timeout fallback to SIGKILL.
 * browser.close() can hang if Chromium is unresponsive (OOM, crash, modal dialog).
 * Second concurrent close on the same browser skips graceful entirely → SIGKILL.
 * Uses process-group kill (detached pid) so renderer children don't survive.
 * @param {import('playwright-core').Browser} browser
 * @param {number} [timeoutMs=5000] — ms before fallback kill
 */
export async function forceKillChromium(browser, timeoutMs = 5000) {
  if (!browser) return;
  const pid = browser.process?.()?.pid;
  // Second-close fast path: skip graceful, kill immediately
  if (forceKillChromium._gracefullyClosing?.has(browser)) {
    forceKillChromium._gracefullyClosing.delete(browser);
    if (pid) {
      try {
        if (process.platform === 'win32') {
          const { execFileSync } = await import('node:child_process');
          execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
        } else {
          process.kill(-pid, 'SIGKILL');
        }
      } catch {
        /* intentionally empty: cleanup error non-fatal */
      }
    }
    return;
  }
  forceKillChromium._gracefullyClosing = forceKillChromium._gracefullyClosing || new Set();
  forceKillChromium._gracefullyClosing.add(browser);
  // The timeout is armed, not owned: on the common path browser.close() resolves
  // in ms and the 5s timer would still be pending, holding the event loop open
  // for the full timeoutMs after the last browser is gone. That is what kept
  // `pagehaul scrape` alive post-close. clearTimeout in finally, below.
  let closeTimer;
  try {
    await Promise.race([
      browser.close(),
      new Promise((_, reject) => {
        closeTimer = setTimeout(() => reject(new Error('close timeout')), timeoutMs);
      }),
    ]);
  } catch {
    if (pid) {
      try {
        if (process.platform === 'win32') {
          const { execFileSync } = await import('node:child_process');
          execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
        } else {
          process.kill(-pid, 'SIGKILL');
        }
      } catch {
        /* intentionally empty: cleanup error non-fatal */
      }
    }
  } finally {
    clearTimeout(closeTimer);
    forceKillChromium._gracefullyClosing.delete(browser);
    // The process is dead, so its TMPDIR can go with it. forceKillChromium is
    // the one chokepoint every kill path routes through, so this covers the
    // warm-pool eviction, the TTL sweep, and the error path at once.
    _cleanupSessionScratch(_scratchByBrowser.get(browser));
    _scratchByBrowser.delete(browser);
    // Same reasoning, same chokepoint: a dead browser must stop being counted as
    // a live one. Without this, _activeBrowsers only ever grows within a process.
    // A parked warm-pool browser IS tracked while alive (triggerShutdown has to
    // kill it or Node never exits), so untracking belongs here rather than at
    // pool-return time — that would deregister a live browser and leak the
    // process. Every kill path lands in this block, so none can miss it.
    _untrackBrowser(browser);
  }
}

// Scratch lifetime must equal BROWSER lifetime, not scrape lifetime: Chromium
// writes shared memory into the TMPDIR it was launched with, so a successful
// scrape that parks the browser in the warm pool must keep its scratch alive.
// Deleting it at scrape end makes the next newContext() die with SIGILL
// ("Creating shared memory in /tmp/pagehaul-*/... failed: No such file or
// directory"). Bind the dir to the browser and let forceKillChromium reap it.
const _scratchByBrowser = new WeakMap();

function _bindSessionScratch(browser, dir) {
  if (browser && dir) _scratchByBrowser.set(browser, dir);
}

// Per-session scratch dir — isolates Chromium's /tmp writes per scrape.
// Without this, SIGKILL skips Chrome's temp-file destructor → orphaned files accumulate.
function _createSessionScratch() {
  try {
    return mkdtempSync(join(tmpdir(), 'pagehaul-'));
  } catch {
    return null;
  }
}

function _cleanupSessionScratch(dir) {
  if (!dir) return;
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    /* intentionally empty: cleanup error non-fatal */
  }
}

export { _createSessionScratch, _cleanupSessionScratch, _bindSessionScratch };
