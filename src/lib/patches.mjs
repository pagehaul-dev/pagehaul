// SPDX-License-Identifier: MIT
// ─── REBROWSER-PATCHES HELPER ────────────────────────────────────────────────
// Shared by browser.mjs (launchScrape) and browser-pool.mjs (borrow).
// Patches are idempotent — _patchApplied guard prevents redundant execFileSync.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

let _patchApplied = false;

// SEC-041: version allowlist prevents supply-chain RCE via compromised rebrowser-patches.
const SAFE_VERSIONS = ['1.0.19'];
// SEC-AUDIT: SHA-256 hash of patcher.js v1.0.19 — verifies binary integrity (MED-5)
// Update this hash when upgrading rebrowser-patches.
const SAFE_PATCHER_HASH = '26082365c9b1068b22a41b3ea5f1c78e900890a13f50abc028fa1490609c9075';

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
    // SEC-AUDIT: verify patcher.js integrity before execution (MED-5)
    const patcherPath = require.resolve('rebrowser-patches/scripts/patcher.js');
    const patcherContent = readFileSync(patcherPath);
    const patcherHash = createHash('sha256').update(patcherContent).digest('hex');
    if (patcherHash !== SAFE_PATCHER_HASH) {
      console.warn?.(`[pagehaul] rebrowser-patches hash mismatch — skipping (possible tampering)`);
      return;
    }
    execFileSync(process.execPath, [patcherPath, 'patch', '--packageName', 'playwright-core'], {
      cwd: new URL('..', import.meta.url).pathname,
      stdio: 'ignore',
      timeout: 15000,
    });
    _patchApplied = true;
  } catch (e) {
    /* ponytail: patch failure is non-fatal — protects scrapes from incompatible playwright-core versions */
    console.warn?.('[pagehaul] rebrowser-patches failed (non-fatal):', e.message);
  }
}
