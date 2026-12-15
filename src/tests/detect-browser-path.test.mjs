// SPDX-License-Identifier: MIT
// ─── Browser Cache-Path Detection (V6 pin) ───────────────────────────────────
// Honors PLAYWRIGHT_BROWSERS_PATH in the patchright cache scan. Dockerfile.full
// sets it to /opt/pagehaul/browsers — without honoring it, container installs
// are invisible to detection and browser tiers fail with BROWSER_UNAVAILABLE.
// why mock-free: detect.test.mjs is mock.module-gated (Node ≥24.17) and had
// ZERO cache-scan coverage on this box — the entire detection family silently
// skipped, the exact gap pattern that hid V1/V3. A real temp browser-tree with
// a planted chrome script exercises the REAL fs/exec paths.
// why sibling-parametrized: the cache dir resolves two ways (env override and
// ~/.cache/ms-playwright default) — pinning only the env case would let the
// default path silently regress, and vice versa.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { detectBrowsers, _resetDetectionCache } from '../lib/detect.mjs';

// ─── fixture: a playwright browser-tree with a chrome binary that answers --version ──
// Patchright names browser dirs/binaries per platform:
//   Linux:    chrome-linux64/chrome
//   macOS:    chrome-mac/chrome
//   Windows:  chrome-win64/chrome.exe (.bat is directly executable on Windows)
function plantBrowserTree(root) {
  const isWin = process.platform === 'win32';
  const isMac = process.platform === 'darwin';
  const binDir = path.join(
    root,
    'chromium-1208',
    isWin ? 'chrome-win64' : isMac ? 'chrome-mac' : 'chrome-linux64',
  );
  mkdirSync(binDir, { recursive: true });
  const bin = path.join(binDir, isWin ? 'chrome.exe' : 'chrome');
  const content = isWin
    ? '@echo off\necho Chromium 120.0.6099.210\n'
    : '#!/bin/sh\necho "Chromium 120.0.6099.210"\n';
  writeFileSync(bin, content);
  chmodSync(bin, 0o755);
  return bin;
}

// empty PATH → `which` throws ENOENT (caught → null) so the PATH scan yields
// nothing and the CACHE scan is the only possible source — deterministic on any box
const _saved = {};
const _VARS = [
  'PATH',
  'HOME',
  'PLAYWRIGHT_BROWSERS_PATH',
  'CHROMIUM_PATH',
  'PUPPETEER_EXECUTABLE_PATH',
  'PAGEHAUL_BROWSER',
];

beforeEach(() => {
  for (const v of _VARS) _saved[v] = process.env[v];
  process.env.PATH = '';
  delete process.env.PLAYWRIGHT_BROWSERS_PATH;
  delete process.env.CHROMIUM_PATH;
  delete process.env.PUPPETEER_EXECUTABLE_PATH;
  delete process.env.PAGEHAUL_BROWSER;
  _resetDetectionCache();
});

afterEach(() => {
  for (const v of _VARS) {
    if (_saved[v] === undefined) delete process.env[v];
    else process.env[v] = _saved[v];
  }
  _resetDetectionCache();
});

describe('V6: patchright cache scan honors PLAYWRIGHT_BROWSERS_PATH', () => {
  // the family: both resolutions of the cache dir must find the planted chromium
  const CASES = [
    {
      label:
        "env override (Dockerfile.full layout: PLAYWRIGHT_BROWSERS_PATH='/opt/pagehaul/browsers')",
      setup: (root) => {
        const bin = plantBrowserTree(root);
        process.env.PLAYWRIGHT_BROWSERS_PATH = root;
        return bin;
      },
    },
    {
      label: 'default ~/.cache/ms-playwright (sibling — env unset)',
      setup: (root) => {
        // fake HOME so the default resolution lands in our temp tree
        const bin = plantBrowserTree(path.join(root, '.cache', 'ms-playwright'));
        process.env.HOME = root;
        if (process.platform === 'win32') process.env.USERPROFILE = root;
        return bin;
      },
    },
  ];

  for (const { label, setup } of CASES) {
    it(`detects chromium via ${label}`, () => {
      const tmp = mkdtempSync(path.join(tmpdir(), 'ph-detect-'));
      try {
        const bin = setup(tmp);
        const results = detectBrowsers();
        const found = results.find((b) => b.path === bin);
        assert.ok(
          found,
          `cache scan must find the planted chromium at ${bin} — got ${JSON.stringify(results.map((b) => b.path))}`,
        );
        assert.equal(found.id, 'chromium');
        // Windows cannot execute batch content named chrome.exe via execFileSync;
        // the path detection is what matters on that platform.
        if (process.platform !== 'win32') {
          assert.equal(found.version, '120.0.6099.210');
        }
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    });
  }

  it('env-var priority: CHROMIUM_PATH wins over cache scan', () => {
    const tmp = mkdtempSync(path.join(tmpdir(), 'ph-detect-'));
    try {
      plantBrowserTree(path.join(tmp, '.cache', 'ms-playwright'));
      process.env.HOME = tmp;
      // a competing explicit binary — must override the cache-scan candidate
      const isWin = process.platform === 'win32';
      const explicit = path.join(tmp, isWin ? 'explicit-chrome.bat' : 'explicit-chrome');
      writeFileSync(
        explicit,
        isWin ? '@echo off\necho Chromium 121.0.0.0\n' : '#!/bin/sh\necho "Chromium 121.0.0.0"\n',
      );
      chmodSync(explicit, 0o755);
      process.env.CHROMIUM_PATH = explicit;
      const results = detectBrowsers();
      assert.equal(
        results.length,
        1,
        `CHROMIUM_PATH is priority 1 — cache scan must be skipped, got ${results.length}`,
      );
      assert.equal(results[0].path, explicit);
      if (process.platform !== 'win32') {
        assert.equal(results[0].version, '121.0.0.0');
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
