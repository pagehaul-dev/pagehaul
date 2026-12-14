// SPDX-License-Identifier: MIT
// Family pin: launchScrape contracts that were previously tested by mocking patchright-core.
// Mock-free by design: mock.module CANNOT intercept `require('patchright-core')` — browser-launch
// uses createRequire (CJS), not an ESM import. These assertions read the source directly.
// Mutation-proven: breaking any asserted pattern turns the corresponding case RED.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const LAUNCH_SRC = readFileSync(join(__dirname, '..', 'lib', 'browser-launch.mjs'), 'utf8');
const RUNNER_SRC = readFileSync(join(__dirname, '..', 'lib', 'browser-runner.mjs'), 'utf8');

function _sliceBetween(src, startAnchor, endAnchor) {
  const start = src.indexOf(startAnchor);
  assert.ok(start > -1, `start anchor not found: ${startAnchor}`);
  const end = src.indexOf(endAnchor, start);
  assert.ok(end > -1, `end anchor not found after start: ${endAnchor}`);
  return src.slice(start, end);
}

describe('launchScrape contracts (mock-free source assertions)', () => {
  // 1. Proxy must be passed via Playwright API option, not --proxy-server CLI flag
  it('buildBrowserEngines passes proxy via API option and filters --proxy-server from args', () => {
    // The proxyOption is built and passed to chromium.launch/firefox.launch as `proxy: proxyOption`
    assert.ok(
      LAUNCH_SRC.includes('proxy: proxyOption'),
      'browser-launch must pass proxy via Playwright API option (proxy: proxyOption)',
    );
    // Chromium flags must filter out --proxy-server from args
    assert.ok(
      LAUNCH_SRC.includes(
        "chromiumFlags = launchFlags.filter((f) => !f.startsWith('--proxy-server'))",
      ),
      'browser-launch must filter --proxy-server from chromium args',
    );
    // Firefox flags also filtered
    assert.ok(
      LAUNCH_SRC.includes('firefoxFlags = chromiumFlags.filter'),
      'browser-launch must filter Chromium-only flags from Firefox args',
    );
  });

  // 2. blockWebrtc adds --disable-webrtc to launch flags
  it('launchScrape adds WEBRTC_FLAGS (--disable-webrtc) when blockWebrtc is true', () => {
    // launchScrape imports WEBRTC_FLAGS from browser-launch and spreads them into launchFlags
    assert.ok(
      RUNNER_SRC.includes("const { WEBRTC_FLAGS } = await import('./browser-launch.mjs')"),
      'launchScrape must import WEBRTC_FLAGS from browser-launch',
    );
    assert.ok(
      RUNNER_SRC.includes('launchFlags = [...launchFlags, ...WEBRTC_FLAGS]'),
      'launchScrape must spread WEBRTC_FLAGS into launchFlags when blockWebrtc is true',
    );
    // WEBRTC_FLAGS is exported as ['--disable-webrtc']
    assert.ok(
      LAUNCH_SRC.includes("export const WEBRTC_FLAGS = ['--disable-webrtc']"),
      "browser-launch must export WEBRTC_FLAGS as ['--disable-webrtc']",
    );
  });

  // 3. On success (non-session), browser is returned to warm pool, not closed
  it('launchScrape returns browser to warm pool on success via _returnToPool', () => {
    // launchScrape calls _returnToPool for non-session browsers on success
    assert.ok(
      RUNNER_SRC.includes('_returnToPool(engine.name, browser, warmPages)'),
      'launchScrape must call _returnToPool to return browser to warm pool on success',
    );
    // Success block: from recordBrowserSuccess to return content (before catch)
    const successBlock = _sliceBetween(
      RUNNER_SRC,
      'recordBrowserSuccess(engine.name);',
      'return content;',
    );
    assert.ok(
      successBlock.includes('_returnToPool(engine.name, browser, warmPages)'),
      'success block must call _returnToPool',
    );
    // The success block should NOT contain forceKillChromium (only in error/finally paths)
    assert.ok(
      !successBlock.includes('forceKillChromium'),
      'success block must NOT call forceKillChromium (that is for error path only)',
    );
  });

  // 4. Error path: browser is killed and pool cleared, not returned
  it('launchScrape kills browser and clears pool on error, does not return to pool', () => {
    // Error path clears pool and force-kills browser
    // Use the comment that's uniquely in the catch block as anchor
    const errorBlock = _sliceBetween(
      RUNNER_SRC,
      '// On error, evict warm browser for this engine',
      'if (idx < engines.length - 1)',
    );
    assert.ok(
      errorBlock.includes('_clearPool(engine.name)'),
      'error block must clear pool for this engine',
    );
    assert.ok(
      errorBlock.includes('forceKillChromium(browser)'),
      'error block must force-kill the browser',
    );
    // The error block (non-session) should NOT contain _returnToPool
    assert.ok(!errorBlock.includes('_returnToPool'), 'error block must NOT call _returnToPool');
  });

  // 5. Firefox launch delegates to _firefoxLaunchOptions, which only passes executablePath
  //    for patchright-managed Firefox (stock system Firefox is intentionally omitted — it lacks
  //    Playwright's juggler patches and would hang on -juggler-pipe until timeout).
  it('Firefox launch delegates executablePath to _firefoxLaunchOptions', () => {
    assert.ok(
      LAUNCH_SRC.includes('const launchFirefox = async () => {'),
      'launchFirefox function must exist',
    );
    const launchFirefoxBody = _sliceBetween(
      LAUNCH_SRC,
      'const launchFirefox = async () => {',
      'const launchFirefoxPersistent = async',
    );
    assert.ok(
      launchFirefoxBody.includes('_firefoxLaunchOptions(isFirefox ? browser.path : firefoxPath)'),
      'Firefox launch must delegate executablePath to _firefoxLaunchOptions',
    );
    // System (non-ms-playwright) Firefox must NOT be passed as executablePath
    assert.ok(
      !launchFirefoxBody.includes('executablePath: isFirefox ? browser.path : firefoxPath'),
      'system Firefox must not be passed inline as executablePath',
    );
  });

  // 5b. _firefoxLaunchOptions conditionally sets executablePath only for managed Firefox
  it('_firefoxLaunchOptions sets executablePath only for ms-playwright Firefox', () => {
    const i = LAUNCH_SRC.indexOf('function _firefoxLaunchOptions');
    assert.ok(i > -1, '_firefoxLaunchOptions must exist');
    const end = LAUNCH_SRC.indexOf('}', LAUNCH_SRC.indexOf('return opts', i));
    assert.ok(end > -1, '_firefoxLaunchOptions closing brace not found');
    const body = LAUNCH_SRC.slice(i, end + 1);
    assert.ok(
      body.includes('_isManagedFirefoxPath'),
      '_firefoxLaunchOptions must guard with _isManagedFirefoxPath',
    );
    assert.ok(
      body.includes('opts.executablePath = executablePath'),
      '_firefoxLaunchOptions must conditionally assign executablePath',
    );
  });

  // 6. All Chromium launch paths pass executablePath (headless-shell parity)
  it('all Chromium launch paths pass executablePath', () => {
    const chromiumLaunch = _sliceBetween(LAUNCH_SRC, 'return chromium.launch({', '});');
    assert.ok(
      chromiumLaunch.includes('executablePath: chromiumPath'),
      'chromium.launch must pass executablePath',
    );

    const chromiumPersistent = _sliceBetween(
      LAUNCH_SRC,
      'chromium.launchPersistentContext(userDataDir, {',
      '});',
    );
    assert.ok(
      chromiumPersistent.includes('executablePath: chromiumPath'),
      'chromium.launchPersistentContext must pass executablePath',
    );
  });
});
