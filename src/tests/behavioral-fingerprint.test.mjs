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
    // Anchored to the deltaX branch, not a bare '0.15'. The bare check passed on the
    // setTimeout wrapper's 0.15 while the deltaX branch was deleted — and vice versa.
    assert.match(
      BEHAVIORAL_SCRIPTS,
      /deltaX === 0\s*&&\s*Math\.random\(\)\s*<\s*0\.15/,
      'the trackpad-like deltaX branch was removed or retuned',
    );
  });

  // ─── Timing Variance ─────────────────────────────────────────────────────────
  // Both timer pins anchor the wrapper to ITS OWN variance constant, with a bounded
  // window. The previous versions used bare includes():
  //   - '0.15' occurs TWICE (deltaX at ~line 73, setTimeout at ~line 97), so each
  //     test was satisfied by the other's constant.
  //   - includes('0.1') is true for '0.15' — '0.1' is a prefix of '0.15' — so the
  //     setInterval test passed on the setTimeout value even with setInterval's own
  //     0.1 deleted.
  // `\b` after 0\.1 is what separates them: in `0.15` there is no word boundary
  // between the `1` and the `5`, so the interval pattern cannot match the timeout one.
  it('wraps setTimeout with 0-15% variance', () => {
    assert.match(
      BEHAVIORAL_SCRIPTS,
      /setTimeout = function\([\s\S]{0,200}?variance = timeout \* 0\.15\b/,
      'setTimeout is no longer wrapped with 15% variance',
    );
  });

  it('wraps setInterval with 10% variance', () => {
    assert.match(
      BEHAVIORAL_SCRIPTS,
      /setInterval = function\([\s\S]{0,200}?variance = timeout \* 0\.1\b/,
      'setInterval is no longer wrapped with 10% variance',
    );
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
    // Anchored to the defineProperty call, not bare '24'. The bare check matched 5
    // places in the script INCLUDING the `// Real screens have colorDepth 24 or 30`
    // comment — so deleting the whole clamp left the test green on its own comment.
    assert.match(
      BEHAVIORAL_SCRIPTS,
      /defineProperty\(screen, 'colorDepth', \{ value: 24\b/,
      'the colorDepth clamp to 24 was removed',
    );
  });

  it('ensures devicePixelRatio >= 1', () => {
    assert.match(
      BEHAVIORAL_SCRIPTS,
      /devicePixelRatio[^\n]{0,80}?<\s*1\b[\s\S]{0,160}?defineProperty\(window, 'devicePixelRatio', \{ value:/,
      'the devicePixelRatio clamp to >= 1 was removed',
    );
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
  it('does NOT wrap WebGL getExtension — the wrapper was a no-op that was itself detectable', () => {
    // This used to assert the wrappers were PRESENT. Both were identity functions
    // (`return origGetExtension.call(this, name)`), so the test only made deleting
    // dead code look like a regression — a presence pin on a no-op is worse than
    // nothing, because it reads as coverage of a behaviour nobody implemented.
    //
    // The wrappers were worse than dead: a native prototype method stringifies as
    // `[native code]` and a JS wrapper does not, so
    // `WebGLRenderingContext.prototype.getExtension.toString()` handed any
    // anti-bot script a free tell. Anti-detection code that adds a detection
    // surface is strictly worse than leaving the native method alone.
    //
    // So the pin is inverted: it fails if the wrapper comes back.
    assert.doesNotMatch(
      BEHAVIORAL_SCRIPTS,
      /WebGL2?RenderingContext\.prototype\.getExtension\s*=/,
      'getExtension is being wrapped again — if the wrapper does not change the ' +
        'result, it is a pure detection tell and must be deleted, not pinned',
    );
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

  // ─── Does NOT re-apply stealth's canvas/AudioContext patches ────────────────
  //
  // WHY this asserts the two names individually: the previous version asserted
  // `A === false || B === false || C === false`, a disjunction of negations that is
  // satisfied as soon as ANY ONE name is absent — so it passed for any script at all,
  // including one that re-patched everything. A pin that cannot fail is worse than no
  // pin: it reads as coverage and silently stops covering.
  //
  // The real boundary: stealth.mjs owns canvas readback and AudioContext fingerprinting
  // and injects those first. behavioral-fingerprint.mjs adds navigator/timing/event
  // patches only, so re-patching canvas or AnalyserNode here would double-wrap an
  // already-patched prototype. WebGL IS present here and is intentional — the
  // behavioral layer randomizes the reported renderer string, which is a different
  // concern from stealth's readback noise, so it is not covered by this invariant.
  it('does not re-apply the canvas and AudioContext patches owned by stealth', () => {
    assert.equal(
      BEHAVIORAL_SCRIPTS.includes('CanvasRenderingContext2D'),
      false,
      'canvas readback is stealth.mjs territory — re-patching it here double-wraps the prototype',
    );
    assert.equal(
      BEHAVIORAL_SCRIPTS.includes('AnalyserNode'),
      false,
      'AudioContext fingerprinting is stealth.mjs territory — same double-wrap risk',
    );
  });

  // The complement, so the two assertions above cannot both pass by the script being empty.
  it('actually carries the behavioral patches it claims to own', () => {
    for (const owned of ['getBattery', 'dispatchEvent']) {
      assert.ok(
        BEHAVIORAL_SCRIPTS.includes(owned),
        `${owned} is a behavioral-fingerprint patch and must be present — an empty script satisfies the previous test vacuously`,
      );
    }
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
