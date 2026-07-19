// SPDX-License-Identifier: MIT
// ─── REBROWSER-PATCHES HELPER ────────────────────────────────────────────────
// Shared by browser.mjs (launchScrape) and browser-pool.mjs (borrow).
// Patches are idempotent — _patchApplied guard prevents redundant execFileSync.

import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

let _patchApplied = false;

// SEC-041: version allowlist prevents supply-chain RCE via compromised rebrowser-patches.
const SAFE_VERSIONS = ['1.0.19'];

/**
 * Apply rebrowser-patches for Chromium to avoid bot detection.
 * Skips on Firefox (patches are Chromium-only). Cached per-process.
 * @param {boolean} isFirefox
 */
export function applyRebrowserPatches(isFirefox) {
  if (isFirefox || _patchApplied) return;
  try {
    const _rpPkg = require('rebrowser-patches/package.json');
    if (!SAFE_VERSIONS.includes(_rpPkg.version)) {
      console.warn?.(
        `[pagehaul] rebrowser-patches v${_rpPkg.version} not in allowlist (${SAFE_VERSIONS.join(',')}) — skipping`,
      );
      return;
    }
    execFileSync(
      process.execPath,
      [
        require.resolve('rebrowser-patches/scripts/patcher.js'),
        'patch',
        '--packageName',
        'playwright-core',
      ],
      { cwd: new URL('..', import.meta.url).pathname, stdio: 'ignore', timeout: 15000 },
    );
    _patchApplied = true;
  } catch (e) {
    /* ponytail: patch failure is non-fatal — protects scrapes from incompatible playwright-core versions */
    console.warn?.('[pagehaul] rebrowser-patches failed (non-fatal):', e.message);
  }
}
