// SPDX-License-Identifier: MIT
// ─── STEALTH SCRIPTS ─────────────────────────────────────────────────────────
// Extracted from browser.mjs — canvas/WebGL/AudioContext fingerprint noise.
// Injected via page.addInitScript before navigation.
// ponytail: self-contained modules — adding/removing one doesn't break others.
// CRITICAL: uses Math.floor(Math.random() * 3) - 1 for uniform {-1, 0, +1}.
// Do NOT use bitwise OR (| 0) — it truncates to 0 for fractional values.

export const STEALTH_SCRIPTS = `
  // Canvas fingerprint noise
  {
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
  }
  // WebGL fingerprint noise — randomize getParameter responses
  {
    const origGetParam = WebGLRenderingContext.prototype.getParameter;
    WebGLRenderingContext.prototype.getParameter = function(pname) {
      if (pname === 37445) return 'Intel Inc.';           // UNMASKED_VENDOR_WEBGL
      if (pname === 37446) return 'Intel Iris OpenGL Engine'; // UNMASKED_RENDERER_WEBGL
      return origGetParam.call(this, pname);
    };
    if (typeof WebGL2RenderingContext !== 'undefined') {
      const origGetParam2 = WebGL2RenderingContext.prototype.getParameter;
      WebGL2RenderingContext.prototype.getParameter = function(pname) {
        if (pname === 37445) return 'Intel Inc.';
        if (pname === 37446) return 'Intel Iris OpenGL Engine';
        return origGetParam2.call(this, pname);
      };
    }
  }
  // AudioContext fingerprint noise — randomize getFloatFrequencyData
  {
    const origGetFloat = AnalyserNode.prototype.getFloatFrequencyData;
    AnalyserNode.prototype.getFloatFrequencyData = function(array) {
      origGetFloat.call(this, array);
      for (let i = 0; i < array.length; i++) {
        array[i] += (Math.random() - 0.5) * 0.01;
      }
    };
  }
  // Navigator fingerprint noise — spoof platform and hardwareConcurrency
  {
    Object.defineProperty(navigator, 'platform', {
      get: () => 'Win32',
      configurable: true,
    });
    Object.defineProperty(navigator, 'hardwareConcurrency', {
      get: () => 8,
      configurable: true,
    });
  }
`;
