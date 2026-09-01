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

  it('spoofs navigator.plugins with randomized count', () => {
    assert.ok(STEALTH_SCRIPTS.includes("'plugins'"));
    assert.ok(STEALTH_SCRIPTS.includes('Math.floor(Math.random() * 4)'));
    assert.ok(STEALTH_SCRIPTS.includes('Chrome PDF Plugin'));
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

  it('overrides Permissions.prototype.query for notifications', () => {
    assert.ok(STEALTH_SCRIPTS.includes('Permissions.prototype.query'));
    assert.ok(STEALTH_SCRIPTS.includes("'notifications'"));
    assert.ok(STEALTH_SCRIPTS.includes("state: 'denied'"));
  });

  it('includes original stealth patches (canvas, WebGL, AudioContext, platform)', () => {
    assert.ok(STEALTH_SCRIPTS.includes('CanvasRenderingContext2D'));
    assert.ok(STEALTH_SCRIPTS.includes('WebGLRenderingContext'));
    assert.ok(STEALTH_SCRIPTS.includes('AnalyserNode'));
    assert.ok(STEALTH_SCRIPTS.includes("'Win32'"));
  });
});
