// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { STEALTH_SCRIPTS } from '../lib/stealth.mjs';

/**
 * Verify canvas noise injection works correctly.
 * Tests the canvas portion of STEALTH_SCRIPTS in isolation using vm.runInNewContext
 * with a fake CanvasRenderingContext2D. Avoids stubbing every browser API that
 * the full STEALTH_SCRIPTS touches (WebGL, AudioContext, navigator, etc.).
 */

// Canvas-only noise script extracted from STEALTH_SCRIPTS for isolated testing
const CANVAS_NOISE_SCRIPT = `
  const origGetImageData = CanvasRenderingContext2D.prototype.getImageData;
  CanvasRenderingContext2D.prototype.getImageData = function(...args) {
    const imgData = origGetImageData.apply(this, args);
    const data = imgData.data;
    for (let i = 0; i < data.length; i += 4) {
      data[i]     = Math.min(255, Math.max(0, data[i]     + (Math.floor(Math.random() * 3) - 1)));
      data[i + 1] = Math.min(255, Math.max(0, data[i + 1] + (Math.floor(Math.random() * 3) - 1)));
      data[i + 2] = Math.min(255, Math.max(0, data[i + 2] + (Math.floor(Math.random() * 3) - 1)));
    }
    return imgData;
  };
`;

function runCanvasTest(withNoise) {
  const script = `
    const _originalPixels = [100, 150, 200, 255]; // RGBA
    const CanvasRenderingContext2D = function() {};
    CanvasRenderingContext2D.prototype.getImageData = function(...args) {
      return {
        data: new Uint8ClampedArray([..._originalPixels]),
        width: 1,
        height: 1,
      };
    };
    const ctx = new CanvasRenderingContext2D();
    ${withNoise ? CANVAS_NOISE_SCRIPT : ''}
    const imgData = ctx.getImageData(0, 0, 1, 1);
    JSON.stringify(Array.from(imgData.data));
  `;
  const result = vm.runInNewContext(script, {}, { timeout: 1000 });
  return JSON.parse(result);
}

describe('Stealth canvas noise verification', () => {
  it('STEALTH_SCRIPTS is a non-empty string with expected patterns', () => {
    assert.ok(typeof STEALTH_SCRIPTS === 'string');
    assert.ok(STEALTH_SCRIPTS.length > 100);
    assert.ok(STEALTH_SCRIPTS.includes('getImageData'), 'should patch getImageData');
    assert.ok(STEALTH_SCRIPTS.includes('getParameter'), 'should patch WebGL getParameter');
    assert.ok(
      STEALTH_SCRIPTS.includes('Math.floor(Math.random() * 3) - 1'),
      'should use uniform {-1, 0, +1} noise (not bitwise OR)',
    );
  });

  it('canvas output differs between noise-on and noise-off', () => {
    const samples = [];
    for (let i = 0; i < 5; i++) {
      samples.push(runCanvasTest(true));
    }
    const original = [100, 150, 200, 255];
    const hasNoise = samples.some(
      (s) => s[0] !== original[0] || s[1] !== original[1] || s[2] !== original[2],
    );
    assert.ok(hasNoise, 'At least one sample should differ from original pixels');
  });

  it('noise-on output is non-deterministic across calls', () => {
    const samples = [];
    for (let i = 0; i < 10; i++) {
      samples.push(runCanvasTest(true));
    }
    const unique = new Set(samples.map((s) => JSON.stringify(s)));
    assert.ok(unique.size > 1, `Expected non-deterministic, got ${unique.size} unique samples`);
  });

  it('without noise, output is deterministic', () => {
    const results = [];
    for (let i = 0; i < 5; i++) {
      results.push(runCanvasTest(false));
    }
    const allSame = results.every((r) => JSON.stringify(r) === JSON.stringify(results[0]));
    assert.ok(allSame, 'Without noise, getImageData should return consistent values');
  });
});
