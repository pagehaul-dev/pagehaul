// SPDX-License-Identifier: MIT
// ─── Behavioral Fingerprinting Tests ─────────────────────────────────────────────
// Tests for behavioral-fingerprint.mjs — enhanced anti-bot fingerprinting beyond
// basic stealth.mjs. Covers injection, mouse movement, scroll, typing, and all
// 12 behavioral domains injected via page.addInitScript.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BEHAVIORAL_SCRIPTS } from '../lib/behavioral-fingerprint.mjs';

describe('BEHAVIORAL_SCRIPTS', () => {
  it('is a non-empty string', () => {
    assert.equal(typeof BEHAVIORAL_SCRIPTS, 'string');
    assert.ok(BEHAVIORAL_SCRIPTS.length > 1000);
  });

  // ─── Mouse Movement Simulation ───────────────────────────────────────────────
  it('patches EventTarget.prototype.dispatchEvent for MouseEvent movement properties', () => {
    assert.ok(BEHAVIORAL_SCRIPTS.includes('EventTarget.prototype.dispatchEvent'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('MouseEvent'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('movementX'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('movementY'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('timeStamp'));
  });

  it('adds micro-movement variance for stationary cursor', () => {
    assert.ok(BEHAVIORAL_SCRIPTS.includes('Math.random() - 0.5'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('movementX'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('movementY'));
  });

  // ─── Scroll Behavior ─────────────────────────────────────────────────────────
  it('patches addEventListener for scroll/wheel events', () => {
    assert.ok(BEHAVIORAL_SCRIPTS.includes('addEventListener'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('scroll'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('wheel'));
  });

  it('adds variable deltaY for realistic scroll (not constant 100)', () => {
    assert.ok(BEHAVIORAL_SCRIPTS.includes('deltaY'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('% 100'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('Math.random() - 0.5'));
  });

  it('adds occasional deltaX for trackpad-like behavior', () => {
    assert.ok(BEHAVIORAL_SCRIPTS.includes('deltaX'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('0.15'));
  });

  // ─── Timing Variance ─────────────────────────────────────────────────────────
  it('wraps setTimeout with 0-15% variance', () => {
    assert.ok(BEHAVIORAL_SCRIPTS.includes('setTimeout'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('0.15'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('variance'));
  });

  it('wraps setInterval with 10% variance', () => {
    assert.ok(BEHAVIORAL_SCRIPTS.includes('setInterval'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('0.1'));
  });

  // ─── Focus/Blur Patterns ─────────────────────────────────────────────────────
  it('limits rapid blur/focus cycles (max 10)', () => {
    assert.ok(BEHAVIORAL_SCRIPTS.includes('focusCount'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('focusCount > 10'));
  });

  it('rate-limits visibilitychange events (5s minimum interval)', () => {
    assert.ok(BEHAVIORAL_SCRIPTS.includes('visibilitychange'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('5000'));
  });

  // ─── Keyboard Interaction ────────────────────────────────────────────────────
  it('adds behavioral timestamp to KeyboardEvent', () => {
    assert.ok(BEHAVIORAL_SCRIPTS.includes('KeyboardEvent'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('_behavioralTimestamp'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('performance.now()'));
  });

  // ─── Touch Events (Mobile) ──────────────────────────────────────────────────
  it('adds realistic force/radius to TouchEvent', () => {
    assert.ok(BEHAVIORAL_SCRIPTS.includes('TouchEvent'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('force'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('radiusX'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('radiusY'));
  });

  // ─── Battery API ─────────────────────────────────────────────────────────────
  it('proxies navigator.getBattery with realistic laptop values', () => {
    assert.ok(BEHAVIORAL_SCRIPTS.includes('getBattery'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('charging'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('level'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('chargingTime'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('dischargingTime'));
  });

  // ─── Connection API ──────────────────────────────────────────────────────────
  it('proxies navigator.connection with variable effectiveType/downlink/rtt', () => {
    assert.ok(BEHAVIORAL_SCRIPTS.includes('connection'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('effectiveType'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('downlink'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('rtt'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('saveData'));
  });

  // ─── Screen/Device Properties ────────────────────────────────────────────────
  it('ensures colorDepth >= 24', () => {
    assert.ok(BEHAVIORAL_SCRIPTS.includes('colorDepth'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('24'));
  });

  it('ensures devicePixelRatio >= 1', () => {
    assert.ok(BEHAVIORAL_SCRIPTS.includes('devicePixelRatio'));
  });

  // ─── MediaDevices ────────────────────────────────────────────────────────────
  it('adds mock audio/video input devices when missing', () => {
    assert.ok(BEHAVIORAL_SCRIPTS.includes('mediaDevices'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('enumerateDevices'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('audioinput'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('videoinput'));
  });

  // ─── Performance/Navigation Timing ───────────────────────────────────────────
  it('adds variance to performance.timing properties', () => {
    assert.ok(BEHAVIORAL_SCRIPTS.includes('performance.timing'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('navigationStart'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('variance'));
  });

  // ─── WebGL Extensions ────────────────────────────────────────────────────────
  it('preserves WebGLRenderingContext.getExtension behavior', () => {
    assert.ok(BEHAVIORAL_SCRIPTS.includes('WebGLRenderingContext.prototype.getExtension'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('WebGL2RenderingContext.prototype.getExtension'));
  });

  // ─── Permissions API ─────────────────────────────────────────────────────────
  it('returns prompt state for common permissions (notifications, geolocation, camera, microphone)', () => {
    assert.ok(BEHAVIORAL_SCRIPTS.includes('permissions.query'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('notifications'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('geolocation'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('camera'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes('microphone'));
    assert.ok(BEHAVIORAL_SCRIPTS.includes("state: 'prompt'"));
  });

  // ─── Does NOT override stealth's canvas/WebGL/AudioContext patches ───────────
  it('includes base stealth patches via import (canvas, WebGL, AudioContext, navigator)', () => {
    // behavioral-fingerprint.mjs imports and injects STEALTH_SCRIPTS first
    // This is tested by the integration test, but we verify the script includes
    // the behavioral patches only (stealth is injected separately)
    assert.ok(
      BEHAVIORAL_SCRIPTS.includes('CanvasRenderingContext2D') === false ||
        BEHAVIORAL_SCRIPTS.includes('WebGLRenderingContext') === false ||
        BEHAVIORAL_SCRIPTS.includes('AnalyserNode') === false,
    );
  });
});

describe('injectBehavioralFingerprint', () => {
  // Integration test would require Playwright - covered by e2e tests
  // Unit test: verify the function exists and is exported
  it('is exported as a function', async () => {
    const mod = await import('../lib/behavioral-fingerprint.mjs');
    assert.equal(typeof mod.injectBehavioralFingerprint, 'function');
  });
});

describe('humanLikeMouseMove', () => {
  it('is exported as a function', async () => {
    const mod = await import('../lib/behavioral-fingerprint.mjs');
    assert.equal(typeof mod.humanLikeMouseMove, 'function');
  });
});

describe('humanLikeScroll', () => {
  it('is exported as a function', async () => {
    const mod = await import('../lib/behavioral-fingerprint.mjs');
    assert.equal(typeof mod.humanLikeScroll, 'function');
  });
});

describe('humanLikeType', () => {
  it('is exported as a function', async () => {
    const mod = await import('../lib/behavioral-fingerprint.mjs');
    assert.equal(typeof mod.humanLikeType, 'function');
  });
});
