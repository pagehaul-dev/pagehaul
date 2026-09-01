// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { STEALTH_SCRIPTS } from '../lib/stealth.mjs';

describe('STEALTH_SCRIPTS', () => {
  it('is a non-empty string', () => {
    assert.equal(typeof STEALTH_SCRIPTS, 'string');
    assert.ok(STEALTH_SCRIPTS.length > 100);
  });

  it('overrides navigator.webdriver to false', () => {
    assert.ok(STEALTH_SCRIPTS.includes("'webdriver'"));
    assert.ok(STEALTH_SCRIPTS.includes('get: () => false'));
  });

  it('spoofs navigator.plugins with exactly 5 real Chrome 130+ plugins', () => {
    assert.ok(STEALTH_SCRIPTS.includes("'plugins'"));
    // Real Chrome 130+ plugin names — do NOT randomize count
    assert.ok(STEALTH_SCRIPTS.includes('PDF Viewer'));
    assert.ok(STEALTH_SCRIPTS.includes('Chrome PDF Viewer'));
    assert.ok(STEALTH_SCRIPTS.includes('Chromium PDF Viewer'));
    assert.ok(STEALTH_SCRIPTS.includes('Microsoft Edge PDF Viewer'));
    assert.ok(STEALTH_SCRIPTS.includes('WebKit built-in PDF'));
    // Must NOT have old deprecated names
    assert.ok(!STEALTH_SCRIPTS.includes('Chrome PDF Plugin'));
    assert.ok(!STEALTH_SCRIPTS.includes('Native Client'));
  });

  it('sets navigator.languages to en-US', () => {
    assert.ok(STEALTH_SCRIPTS.includes("'languages'"));
    assert.ok(STEALTH_SCRIPTS.includes("'en-US', 'en'"));
  });

  it('creates window.chrome.runtime if missing', () => {
    assert.ok(STEALTH_SCRIPTS.includes('window.chrome'));
    assert.ok(STEALTH_SCRIPTS.includes('window.chrome.runtime'));
    assert.ok(STEALTH_SCRIPTS.includes('connect: () => {}'));
    assert.ok(STEALTH_SCRIPTS.includes('sendMessage: () => {}'));
  });

  it('overrides Permissions.prototype.query for notifications to prompt', () => {
    assert.ok(STEALTH_SCRIPTS.includes('Permissions.prototype.query'));
    assert.ok(STEALTH_SCRIPTS.includes("'notifications'"));
    // Real Chrome 130+ returns 'prompt' for fresh sessions, not 'denied'
    assert.ok(STEALTH_SCRIPTS.includes("state: 'prompt'"));
  });

  it('does NOT hardcode navigator.platform (avoids Win32-on-Linux mismatch)', () => {
    assert.ok(
      !STEALTH_SCRIPTS.includes("get: () => 'Win32'"),
      'must not hardcode Win32 — platform should match real host OS',
    );
  });

  it('includes original stealth patches (canvas, WebGL, AudioContext)', () => {
    assert.ok(STEALTH_SCRIPTS.includes('CanvasRenderingContext2D'));
    assert.ok(STEALTH_SCRIPTS.includes('WebGLRenderingContext'));
    assert.ok(STEALTH_SCRIPTS.includes('AnalyserNode'));
  });
});
