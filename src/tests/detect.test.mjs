// SPDX-License-Identifier: MIT
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// why: mock both child_process and fs to test detection paths without real browsers
import { mock } from 'node:test';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
const execSyncMock = mock.fn();
const existsSyncMock = mock.fn(() => false);

// why these are bound rather than merely imported: a bare `import('../lib/
// detect.mjs')` starts the load and throws the promise away, binding nothing.
// Every test body below then referenced four free identifiers — 19 of 19 died
// with `ReferenceError`. On a box without mock.module the bodies early-return,
// so the file reported 19/19 green while asserting nothing.
//
// All four of detect.mjs's exports are bound, not just the one the plan's
// draft named. `_resetDetectionCache` is the one the draft caught; the other
// three are used in the bodies just as often, and binding a subset would leave
// the file in exactly the half-fixed state this campaign keeps finding.
let _resetDetectionCache, detectBrowsers, printBrowserInfo, selectBrowser;
if (hasMockModule) {
  mock.module('node:child_process', {
    namedExports: {
      execFileSync: execSyncMock,
    },
  });
  mock.module('node:fs', {
    namedExports: {
      existsSync: existsSyncMock,
    },
  });

  ({ _resetDetectionCache, detectBrowsers, printBrowserInfo, selectBrowser } =
    await import('../lib/detect.mjs'));
}

beforeEach(() => {
  if (!hasMockModule) return;
  execSyncMock.mock.resetCalls();
  execSyncMock.mock.mockImplementation(() => null);
  existsSyncMock.mock.resetCalls();
  existsSyncMock.mock.mockImplementation(() => false);
  _resetDetectionCache();
  // why: clear env overrides between tests
  delete process.env.PAGEHAUL_BROWSER;
  delete process.env.CHROMIUM_PATH;
  delete process.env.PUPPETEER_EXECUTABLE_PATH;
});

describe('detectBrowsers', () => {
  it('returns empty array when no browsers found', () => {
    if (!hasMockModule) return;
    const result = detectBrowsers();
    assert.deepEqual(result, []);
  });

  it('detects chromium-browser from PATH', () => {
    if (!hasMockModule) return;
    execSyncMock.mock.mockImplementation((cmd, args) => {
      if (args[0] === 'chromium-browser') return '/usr/bin/chromium-browser';
      if (args[0] === '--version') return 'Chromium 120.0.6099.210\n';
      return null;
    });
    const result = detectBrowsers();
    assert.equal(result.length, 1);
    assert.equal(result[0].id, 'chromium');
    assert.equal(result[0].path, '/usr/bin/chromium-browser');
    assert.equal(result[0].engine, 'chromium');
    assert.equal(result[0].fingerprintCoherent, true);
    assert.equal(result[0].version, '120.0.6099.210');
    assert.equal(result[0].icon, '🟡');
  });

  it('detects Google Chrome from PATH', () => {
    if (!hasMockModule) return;
    execSyncMock.mock.mockImplementation((cmd, args) => {
      if (args[0] === 'google-chrome-stable') return '/usr/bin/google-chrome-stable';
      if (args[0] === '--version') return 'Google Chrome 120.0.6099.109\n';
      return null;
    });
    const result = detectBrowsers();
    assert.equal(result.length, 1);
    assert.equal(result[0].id, 'chrome');
    assert.equal(result[0].path, '/usr/bin/google-chrome-stable');
    assert.equal(result[0].engine, 'chromium');
    assert.equal(result[0].fingerprintCoherent, true);
    assert.equal(result[0].version, '120.0.6099.109');
  });

  it('detects Firefox from PATH', () => {
    if (!hasMockModule) return;
    execSyncMock.mock.mockImplementation((cmd, args) => {
      if (args[0] === 'firefox') return '/usr/bin/firefox';
      if (args[0] === '--version') return 'Mozilla Firefox 121.0\n';
      return null;
    });
    const result = detectBrowsers();
    assert.equal(result.length, 1);
    assert.equal(result[0].id, 'firefox');
    assert.equal(result[0].path, '/usr/bin/firefox');
    assert.equal(result[0].engine, 'firefox');
    assert.equal(result[0].fingerprintCoherent, false);
    assert.equal(result[0].icon, '🟢');
    assert.equal(result[0].tier, 'light');
  });

  it('detects multiple browsers and sorts by preference', () => {
    if (!hasMockModule) return;
    execSyncMock.mock.mockImplementation((cmd, args) => {
      if (args[0] === 'firefox') return '/usr/bin/firefox';
      if (args[0] === 'google-chrome-stable') return '/usr/bin/google-chrome-stable';
      if (args[0] === '--version') return '120.0.0.0\n';
      return null;
    });
    const result = detectBrowsers();
    assert.equal(result.length, 2);
    // Chrome before Firefox in preference order
    assert.equal(result[0].id, 'chrome');
    assert.equal(result[1].id, 'firefox');
  });

  it('respects CHROMIUM_PATH env var override', () => {
    if (!hasMockModule) return;
    process.env.CHROMIUM_PATH = '/opt/my-chromium/chrome';
    existsSyncMock.mock.mockImplementation((p) => p === '/opt/my-chromium/chrome');
    execSyncMock.mock.mockImplementation((cmd, args) => {
      if (args[0] === '--version') return 'Custom Chrome 119.0.0.0\n';
      return null;
    });
    const result = detectBrowsers();
    assert.equal(result.length, 1);
    assert.equal(result[0].path, '/opt/my-chromium/chrome');
    // why: when env path is set, it's treated as chromium by default (unless path contains 'firefox' or 'edge')
    assert.equal(result[0].engine, 'chromium');
  });

  it('respects CHROMIUM_PATH pointing to Firefox', () => {
    if (!hasMockModule) return;
    process.env.CHROMIUM_PATH = '/usr/local/bin/firefox';
    existsSyncMock.mock.mockImplementation((p) => p === '/usr/local/bin/firefox');
    execSyncMock.mock.mockImplementation((cmd, args) => {
      if (args[0] === '--version') return 'Mozilla Firefox 121.0\n';
      return null;
    });
    const result = detectBrowsers();
    assert.equal(result.length, 1);
    assert.equal(result[0].id, 'firefox');
    assert.equal(result[0].engine, 'firefox');
  });

  it('respects PUPPETEER_EXECUTABLE_PATH env var', () => {
    if (!hasMockModule) return;
    process.env.PUPPETEER_EXECUTABLE_PATH = '/snap/bin/chromium';
    existsSyncMock.mock.mockImplementation((p) => p === '/snap/bin/chromium');
    execSyncMock.mock.mockImplementation((cmd, args) => {
      if (args[0] === '--version') return 'Chromium 118.0.0.0\n';
      return null;
    });
    const result = detectBrowsers();
    assert.equal(result.length, 1);
    assert.equal(result[0].path, '/snap/bin/chromium');
  });

  it('detects macOS /Applications paths', () => {
    if (!hasMockModule) return;
    // why: macOS doesn't need which — we check known application bundle paths
    const macPath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    existsSyncMock.mock.mockImplementation((p) => p === macPath);
    execSyncMock.mock.mockImplementation((cmd, args) => {
      if (args[0] === '--version') return 'Google Chrome 120.0.6099.109\n';
      return null;
    });
    const result = detectBrowsers();
    assert.equal(result.length, 1);
    assert.equal(result[0].id, 'chrome');
    assert.equal(result[0].path, macPath);
  });

  it('version parsing from --version output', () => {
    if (!hasMockModule) return;
    execSyncMock.mock.mockImplementation((cmd, args) => {
      if (args[0] === 'chromium-browser') return '/usr/bin/chromium-browser';
      if (args[0] === '--version')
        return 'Chromium 120.0.6099.210 built on Ubuntu, running on Ubuntu 22.04\n';
      return null;
    });
    const result = detectBrowsers();
    assert.equal(result[0].version, '120.0.6099.210');
  });

  it('handles version probe failure gracefully', () => {
    if (!hasMockModule) return;
    execSyncMock.mock.mockImplementation((cmd, args) => {
      if (args[0] === 'chromium-browser') return '/usr/bin/chromium-browser';
      // why: --version can fail on some broken installs
      if (args[0] === '--version') throw new Error('ENOENT');
      return null;
    });
    const result = detectBrowsers();
    assert.equal(result.length, 1);
    assert.equal(result[0].version, null);
  });
});

describe('selectBrowser', () => {
  it('returns null when no browsers found', () => {
    if (!hasMockModule) return;
    const result = selectBrowser();
    assert.equal(result, null);
  });

  it('returns first detected browser by default', () => {
    if (!hasMockModule) return;
    execSyncMock.mock.mockImplementation((cmd, args) => {
      if (args[0] === 'chromium-browser') return '/usr/bin/chromium-browser';
      if (args[0] === '--version') return 'Chromium 120.0.0.0\n';
      return null;
    });
    const result = selectBrowser();
    assert.equal(result.id, 'chromium');
  });

  it('respects PAGEHAUL_BROWSER env var', () => {
    if (!hasMockModule) return;
    process.env.PAGEHAUL_BROWSER = 'firefox';
    execSyncMock.mock.mockImplementation((cmd, args) => {
      if (args[0] === 'firefox') return '/usr/bin/firefox';
      if (args[0] === 'chromium-browser') return '/usr/bin/chromium-browser';
      if (args[0] === '--version') return '120.0.0.0\n';
      return null;
    });
    const result = selectBrowser();
    assert.equal(result.id, 'firefox');
  });

  it('respects preferences.prefer option', () => {
    if (!hasMockModule) return;
    execSyncMock.mock.mockImplementation((cmd, args) => {
      if (args[0] === 'firefox') return '/usr/bin/firefox';
      if (args[0] === 'chromium-browser') return '/usr/bin/chromium-browser';
      if (args[0] === '--version') return '120.0.0.0\n';
      return null;
    });
    const result = selectBrowser({ prefer: 'firefox' });
    assert.equal(result.id, 'firefox');
  });

  it('falls back to auto-detect when PAGEHAUL_BROWSER not found', () => {
    if (!hasMockModule) return;
    process.env.PAGEHAUL_BROWSER = 'nonexistent';
    execSyncMock.mock.mockImplementation((cmd, args) => {
      if (args[0] === 'chromium-browser') return '/usr/bin/chromium-browser';
      if (args[0] === '--version') return 'Chromium 120.0.0.0\n';
      return null;
    });
    const result = selectBrowser();
    assert.equal(result.id, 'chromium');
  });
});

describe('printBrowserInfo', () => {
  it('calls without error when no browser found', () => {
    if (!hasMockModule) return;
    // why: printBrowserInfo is a side-effect function (outputs to stderr).
    // We verify it doesn't throw, not its output (which depends on console.error mocking).
    assert.doesNotThrow(() => printBrowserInfo());
  });

  it('calls without error when browser found', () => {
    if (!hasMockModule) return;
    execSyncMock.mock.mockImplementation((cmd, args) => {
      if (args[0] === 'chromium-browser') return '/usr/bin/chromium-browser';
      if (args[0] === '--version') return 'Chromium 120.0.0.0\n';
      return null;
    });
    assert.doesNotThrow(() => printBrowserInfo());
  });

  it('accepts quiet option without error', () => {
    if (!hasMockModule) return;
    execSyncMock.mock.mockImplementation((cmd, args) => {
      if (args[0] === 'chromium-browser') return '/usr/bin/chromium-browser';
      if (args[0] === '--version') return 'Chromium 120.0.0.0\n';
      return null;
    });
    assert.doesNotThrow(() => printBrowserInfo({ quiet: true }));
  });
});
