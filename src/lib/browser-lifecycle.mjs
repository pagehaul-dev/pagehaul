// SPDX-License-Identifier: MIT
// ─── Browser Lifecycle Management ──────────────────────────────────────────────
// Force-kill, graceful shutdown, session scratch directories

import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

/**
 * Force-close a Playwright browser with timeout fallback to SIGKILL.
 * browser.close() can hang if Chromium is unresponsive (OOM, crash, modal dialog).
 * Second concurrent close on the same browser skips graceful entirely → SIGKILL.
 * Uses process-group kill (detached pid) so renderer children don't survive.
 * @param {import('playwright-core').Browser} browser
 * @param {number} [timeoutMs=5000] — ms before fallback kill
 */
export async function forceKillChromium(browser, timeoutMs = 5000) {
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
  try {
    await Promise.race([
      browser.close(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('close timeout')), timeoutMs)),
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
    forceKillChromium._gracefullyClosing.delete(browser);
  }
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

export { _createSessionScratch, _cleanupSessionScratch };
