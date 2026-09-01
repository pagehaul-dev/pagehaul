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
  // platform: use real navigator.platform (don't hardcode — 'Win32' on Linux is a detectable mismatch)
  {
    Object.defineProperty(navigator, 'hardwareConcurrency', {
      get: () => 8,
      configurable: true,
    });
  }
  // navigator.webdriver — #1 bot detection flag. patchright does NOT handle this.
  {
    Object.defineProperty(navigator, 'webdriver', {
      get: () => false,
      configurable: true,
    });
  }
  // navigator.plugins — headless has empty array. Use real Chrome 130+ plugin set (exactly 5).
  // Do NOT randomize count — real Chrome reports exactly 5 for a given version.
  {
    const chromePlugins = [
      { name: 'PDF Viewer',       filename: 'internal-pdf-viewer', description: 'Portable Document Format' },
      { name: 'Chrome PDF Viewer', filename: 'internal-pdf-viewer', description: 'Portable Document Format' },
      { name: 'Chromium PDF Viewer', filename: 'internal-pdf-viewer', description: 'Portable Document Format' },
      { name: 'Microsoft Edge PDF Viewer', filename: 'internal-pdf-viewer', description: 'Portable Document Format' },
      { name: 'WebKit built-in PDF', filename: 'internal-pdf-viewer', description: 'Portable Document Format' },
    ];
    Object.defineProperty(navigator, 'plugins', {
      get: () => chromePlugins,
      configurable: true,
    });
  }
  // navigator.languages — should match Accept-Language header
  {
    Object.defineProperty(navigator, 'languages', {
      get: () => ['en-US', 'en'],
      configurable: true,
    });
  }
  // chrome.runtime — missing in headless Chrome
  {
    if (!window.chrome) window.chrome = {};
    if (!window.chrome.runtime) {
      window.chrome.runtime = {
        connect: () => {},
        sendMessage: () => {},
      };
    }
  }
  // Permissions.query — notifications returns 'prompt' for fresh sessions (real Chrome behavior)
  {
    const origQuery = Permissions.prototype.query;
    Permissions.prototype.query = function(desc) {
      if (desc && desc.name === 'notifications') {
        return Promise.resolve({ state: 'prompt', onchange: null });
      }
      return origQuery.call(this, desc);
    };
  }
`;
