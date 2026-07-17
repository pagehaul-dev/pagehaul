// SPDX-License-Identifier: MIT
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// why: mock both child_process and fs to test detection paths without real browsers
import { mock } from 'node:test';
const execSyncMock = mock.fn();
const existsSyncMock = mock.fn(() => false);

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

const { detectBrowsers, selectBrowser, formatBrowserList, printBrowserInfo, _resetDetectionCache } =
  await import('../lib/detect.mjs');

beforeEach(() => {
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
    const result = detectBrowsers();
    assert.deepEqual(result, []);
  });

  it('detects chromium-browser from PATH', () => {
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
    assert.equal(result[0].stealth, true);
    assert.equal(result[0].version, '120.0.6099.210');
    assert.equal(result[0].icon, '🟡');
  });

  it('detects Google Chrome from PATH', () => {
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
    assert.equal(result[0].stealth, true);
    assert.equal(result[0].version, '120.0.6099.109');
  });

  it('detects Firefox from PATH', () => {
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
    assert.equal(result[0].stealth, false);
    assert.equal(result[0].icon, '🟢');
    assert.equal(result[0].tier, 'light');
  });

  it('detects multiple browsers and sorts by preference', () => {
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
    const result = selectBrowser();
    assert.equal(result, null);
  });

  it('returns first detected browser by default', () => {
    execSyncMock.mock.mockImplementation((cmd, args) => {
      if (args[0] === 'chromium-browser') return '/usr/bin/chromium-browser';
      if (args[0] === '--version') return 'Chromium 120.0.0.0\n';
      return null;
    });
    const result = selectBrowser();
    assert.equal(result.id, 'chromium');
  });

  it('respects PAGEHAUL_BROWSER env var', () => {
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

describe('formatBrowserList', () => {
  it('returns message when no browsers found', () => {
    assert.equal(formatBrowserList(), 'No browsers found.');
  });

  it('formats single browser', () => {
    execSyncMock.mock.mockImplementation((cmd, args) => {
      if (args[0] === 'chromium-browser') return '/usr/bin/chromium-browser';
      if (args[0] === '--version') return 'Chromium 120.0.0.0\n';
      return null;
    });
    const list = formatBrowserList();
    assert.ok(list.includes('[1]'));
    assert.ok(list.includes('Chromium'));
    assert.ok(list.includes('/usr/bin/chromium-browser'));
  });

  it('formats multiple browsers', () => {
    execSyncMock.mock.mockImplementation((cmd, args) => {
      if (args[0] === 'firefox') return '/usr/bin/firefox';
      if (args[0] === 'google-chrome-stable') return '/usr/bin/google-chrome-stable';
      if (args[0] === '--version') return '120.0.0.0\n';
      return null;
    });
    const list = formatBrowserList();
    assert.ok(list.includes('[1]'));
    assert.ok(list.includes('[2]'));
  });
});

describe('printBrowserInfo', () => {
  it('calls without error when no browser found', () => {
    // why: printBrowserInfo is a side-effect function (outputs to stderr).
    // We verify it doesn't throw, not its output (which depends on console.error mocking).
    assert.doesNotThrow(() => printBrowserInfo());
  });

  it('calls without error when browser found', () => {
    execSyncMock.mock.mockImplementation((cmd, args) => {
      if (args[0] === 'chromium-browser') return '/usr/bin/chromium-browser';
      if (args[0] === '--version') return 'Chromium 120.0.0.0\n';
      return null;
    });
    assert.doesNotThrow(() => printBrowserInfo());
  });

  it('accepts quiet option without error', () => {
    execSyncMock.mock.mockImplementation((cmd, args) => {
      if (args[0] === 'chromium-browser') return '/usr/bin/chromium-browser';
      if (args[0] === '--version') return 'Chromium 120.0.0.0\n';
      return null;
    });
    assert.doesNotThrow(() => printBrowserInfo({ quiet: true }));
  });
});
