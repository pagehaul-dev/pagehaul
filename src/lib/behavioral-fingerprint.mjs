// SPDX-License-Identifier: MIT
// ─── BEHAVIORAL FINGERPRINTING ─────────────────────────────────────────────────
// Enhanced anti-bot fingerprinting beyond basic stealth.mjs spoofing.
// Implements realistic browser behavioral patterns: mouse movement, scroll,
// timing variance, and interaction sequences that distinguish humans from bots.
// Runs in browser context via page.addInitScript + page.evaluate().

/**
 * Injects behavioral fingerprinting scripts into a Playwright page.
 * Call before any navigation for maximum effectiveness.
 * @param {import('patchright-core').Page} page - Playwright page
 * @returns {Promise<void>}
 */
export async function injectBehavioralFingerprint(page) {
  // First inject the base stealth scripts (canvas/WebGL/AudioContext/navigator)
  const { STEALTH_SCRIPTS } = await import('./stealth.mjs');
  await page.addInitScript(STEALTH_SCRIPTS);

  // Then inject behavioral fingerprinting
  await page.addInitScript(BEHAVIORAL_SCRIPTS);
}

export const BEHAVIORAL_SCRIPTS = `
  // ─── Mouse Movement Simulation ───────────────────────────────────────────────
  // Real humans have curved, variable-speed mouse paths. Bots often move linearly
  // or instantly. We patch MouseEvent to add realistic movement data.
  (function() {
    const origDispatchEvent = EventTarget.prototype.dispatchEvent;
    EventTarget.prototype.dispatchEvent = function(event) {
      if (event instanceof MouseEvent) {
        // Add realistic movement properties that anti-bot checks look for
        if (event.movementX === 0 && event.movementY === 0 && event.type === 'mousemove') {
          // Simulate micro-movements for stationary cursor
          Object.defineProperty(event, 'movementX', {
            value: Math.floor((Math.random() - 0.5) * 2),
            configurable: true,
          });
          Object.defineProperty(event, 'movementY', {
            value: Math.floor((Math.random() - 0.5) * 2),
            configurable: true,
          });
        }
        // Add realistic timestamp variance
        if (!event.timeStamp || event.timeStamp < 1000) {
          Object.defineProperty(event, 'timeStamp', {
            value: performance.now() + Math.random() * 10,
            configurable: true,
          });
        }
      }
      return origDispatchEvent.call(this, event);
    };
  })();

  // ─── Scroll Behavior ─────────────────────────────────────────────────────────
  // Real users scroll with momentum, variable speed, and pauses.
  // We patch scroll events to add realistic delta values.
  (function() {
    const origAddEventListener = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function(type, listener, options) {
      if (type === 'scroll' || type === 'wheel') {
        const wrapped = function(event) {
          // Add realistic scroll behavior markers
          if (event instanceof WheelEvent) {
            // Real scroll has variable deltaY, not constant
            if (event.deltaY !== 0 && Math.abs(event.deltaY) % 100 === 0) {
              Object.defineProperty(event, 'deltaY', {
                value: event.deltaY + Math.floor((Math.random() - 0.5) * 20),
                configurable: true,
              });
            }
            // Real scroll has deltaX occasionally (trackpad)
            if (event.deltaX === 0 && Math.random() < 0.15) {
              Object.defineProperty(event, 'deltaX', {
                value: Math.floor((Math.random() - 0.5) * 30),
                configurable: true,
              });
            }
          }
          return listener.call(this, event);
        };
        return origAddEventListener.call(this, type, wrapped, options);
      }
      return origAddEventListener.call(this, type, listener, options);
    };
  })();

  // ─── Timing Variance ─────────────────────────────────────────────────────────
  // Real users have variable reaction times. We add jitter to setTimeout/setInterval
  // to prevent timing-based bot detection.
  (function() {
    const origSetTimeout = window.setTimeout;
    const origSetInterval = window.setInterval;

    window.setTimeout = function(handler, timeout, ...args) {
      // Add 0-15% variance to timeouts (humans aren't perfectly consistent)
      const variance = timeout * 0.15;
      const actualTimeout = timeout + (Math.random() - 0.5) * 2 * variance;
      return origSetTimeout.call(this, handler, Math.max(0, actualTimeout), ...args);
    };

    window.setInterval = function(handler, timeout, ...args) {
      const variance = timeout * 0.1;
      const actualTimeout = timeout + (Math.random() - 0.5) * 2 * variance;
      return origSetInterval.call(this, handler, Math.max(1, actualTimeout), ...args);
    };
  })();

  // ─── Focus/Blur Patterns ─────────────────────────────────────────────────────
  // Real users switch tabs, focus/blur windows. Simulate realistic focus patterns.
  (function() {
    let focusCount = 0;
    const origBlur = window.blur;
    const origFocus = window.focus;

    window.blur = function() {
      focusCount++;
      // Real users don't blur/focus rapidly
      if (focusCount > 10) return;
      return origBlur.call(this);
    };

    window.focus = function() {
      return origFocus.call(this);
    };

    // Simulate occasional visibility changes (tab switching)
    let visibilityChanges = 0;
    const origDispatchEvent2 = EventTarget.prototype.dispatchEvent;
    EventTarget.prototype.dispatchEvent = function(event) {
      if (event.type === 'visibilitychange' && visibilityChanges < 3) {
        visibilityChanges++;
        // Add realistic timing for visibility change
        const now = performance.now();
        if (now - (this._lastVisibilityChange || 0) < 5000) {
          // Too fast — suppress to avoid detection
          return true;
        }
        this._lastVisibilityChange = now;
      }
      return origDispatchEvent2.call(this, event);
    };
  })();

  // ─── Keyboard Interaction ────────────────────────────────────────────────────
  // Real typing has variable key press durations and intervals.
  (function() {
    const origInitKeyboardEvent = KeyboardEvent.prototype.initKeyboardEvent ||
      function() {};
    const origDispatchEvent3 = EventTarget.prototype.dispatchEvent;
    EventTarget.prototype.dispatchEvent = function(event) {
      if (event instanceof KeyboardEvent) {
        // Add realistic key press timing
        if (!event._behavioralTimestamp) {
          Object.defineProperty(event, '_behavioralTimestamp', {
            value: performance.now(),
            configurable: true,
          });
        }
      }
      return origDispatchEvent3.call(this, event);
    };
  })();

  // ─── Touch Events (Mobile) ──────────────────────────────────────────────────
  // Real touch has pressure, radius, and multi-touch variance.
  (function() {
    if (typeof TouchEvent !== 'undefined') {
      const origTouchEvent = window.TouchEvent;
      window.TouchEvent = function(type, init) {
        const event = new origTouchEvent(type, init);
        // Add realistic touch properties if missing
        if (event.touches && event.touches.length > 0) {
          for (const touch of event.touches) {
            if (touch.force === 0) {
              Object.defineProperty(touch, 'force', {
                value: 0.5 + Math.random() * 0.5,
                configurable: true,
              });
            }
            if (touch.radiusX === 0 && touch.radiusY === 0) {
              Object.defineProperty(touch, 'radiusX', {
                value: 20 + Math.random() * 30,
                configurable: true,
              });
              Object.defineProperty(touch, 'radiusY', {
                value: 20 + Math.random() * 30,
                configurable: true,
              });
            }
          }
        }
        return event;
      };
    }
  })();

  // ─── Battery API (if available) ──────────────────────────────────────────────
  // Some anti-bot checks battery status — real laptops have batteries.
  (function() {
    if ('getBattery' in navigator) {
      const origGetBattery = navigator.getBattery;
      navigator.getBattery = async function() {
        const battery = await origGetBattery.call(this);
        // Return realistic laptop battery values
        const handler = {
          get(target, prop) {
            if (prop === 'charging') return Math.random() > 0.3;
            if (prop === 'level') return 0.3 + Math.random() * 0.7;
            if (prop === 'chargingTime') return target.charging ? 0 : 3600 + Math.random() * 7200;
            if (prop === 'dischargingTime') return target.charging ? Infinity : 3600 + Math.random() * 14400;
            return target[prop];
          },
        };
        return new Proxy(battery, handler);
      };
    }
  })();

  // ─── Connection API ──────────────────────────────────────────────────────────
  // Real connections have variable effectiveType and downlink.
  (function() {
    if ('connection' in navigator) {
      const origConnection = navigator.connection;
      const handler = {
        get(target, prop) {
          if (prop === 'effectiveType') return ['4g', '3g', 'slow-2g'][Math.floor(Math.random() * 3)];
          if (prop === 'downlink') return 1.5 + Math.random() * 8;
          if (prop === 'rtt') return 50 + Math.random() * 200;
          if (prop === 'saveData') return Math.random() > 0.7;
          return target[prop];
        },
      };
      Object.defineProperty(navigator, 'connection', {
        get: () => new Proxy(origConnection, handler),
        configurable: true,
      });
    }
  })();

  // ─── Screen/Device Properties ────────────────────────────────────────────────
  // Ensure screen properties are consistent and realistic.
  (function() {
    // Real screens have colorDepth 24 or 30
    if (screen.colorDepth < 24) {
      Object.defineProperty(screen, 'colorDepth', { value: 24, configurable: true });
    }
    if (screen.pixelDepth < 24) {
      Object.defineProperty(screen, 'pixelDepth', { value: 24, configurable: true });
    }
    // Real devices have devicePixelRatio >= 1
    if (!window.devicePixelRatio || window.devicePixelRatio < 1) {
      Object.defineProperty(window, 'devicePixelRatio', { value: 1 + Math.random() * 2, configurable: true });
    }
  })();

  // ─── MediaDevices ────────────────────────────────────────────────────────────
  // Real browsers have media devices (camera, microphone).
  (function() {
    if ('mediaDevices' in navigator && 'enumerateDevices' in navigator.mediaDevices) {
      const origEnumerateDevices = navigator.mediaDevices.enumerateDevices;
      navigator.mediaDevices.enumerateDevices = async function() {
        const devices = await origEnumerateDevices.call(this);
        // Add realistic audio/video input devices if none present
        const hasAudioInput = devices.some(d => d.kind === 'audioinput');
        const hasVideoInput = devices.some(d => d.kind === 'videoinput');
        const mockDevices = [];
        if (!hasAudioInput) {
          mockDevices.push({
            deviceId: 'mock-audio-' + Math.random().toString(36).slice(2),
            kind: 'audioinput',
            label: 'Default - Microphone (Realtek High Definition Audio)',
            groupId: 'mock-group-' + Math.random().toString(36).slice(2),
          });
        }
        if (!hasVideoInput) {
          mockDevices.push({
            deviceId: 'mock-video-' + Math.random().toString(36).slice(2),
            kind: 'videoinput',
            label: 'Integrated Webcam',
            groupId: 'mock-group-' + Math.random().toString(36).slice(2),
          });
        }
        return [...devices, ...mockDevices];
      };
    }
  })();

  // ─── Performance/Navigation Timing ───────────────────────────────────────────
  // Real navigation timing has variance.
  (function() {
    if ('performance' in window && 'timing' in performance) {
      const timing = performance.timing;
      // Add small variance to navigation timing to avoid fingerprinting
      const variance = () => Math.floor(Math.random() * 5);
      const props = ['navigationStart', 'fetchStart', 'domainLookupStart', 'domainLookupEnd',
        'connectStart', 'connectEnd', 'requestStart', 'responseStart', 'responseEnd'];
      for (const prop of props) {
        if (timing[prop] > 0) {
          Object.defineProperty(timing, prop, {
            value: timing[prop] + variance(),
            configurable: true,
          });
        }
      }
    }
  })();

  // ─── WebGL Extensions ────────────────────────────────────────────────────────
  // Some anti-bot checks enumerate WebGL extensions.
  (function() {
    const origGetExtension = WebGLRenderingContext.prototype.getExtension;
    WebGLRenderingContext.prototype.getExtension = function(name) {
      const result = origGetExtension.call(this, name);
      // Always return the extension if it exists (real browser behavior)
      return result;
    };
    if (typeof WebGL2RenderingContext !== 'undefined') {
      const origGetExtension2 = WebGL2RenderingContext.prototype.getExtension;
      WebGL2RenderingContext.prototype.getExtension = function(name) {
        return origGetExtension2.call(this, name);
      };
    }
  })();

  // ─── Permissions API ─────────────────────────────────────────────────────────
  // Real browsers have varying permission states.
  (function() {
    if ('permissions' in navigator) {
      const origQuery = navigator.permissions.query;
      navigator.permissions.query = function(permissionDesc) {
        // Return realistic defaults for common permissions
        if (permissionDesc && permissionDesc.name === 'notifications') {
          return Promise.resolve({ state: 'prompt', onchange: null });
        }
        if (permissionDesc && permissionDesc.name === 'geolocation') {
          return Promise.resolve({ state: 'prompt', onchange: null });
        }
        if (permissionDesc && permissionDesc.name === 'camera') {
          return Promise.resolve({ state: 'prompt', onchange: null });
        }
        if (permissionDesc && permissionDesc.name === 'microphone') {
          return Promise.resolve({ state: 'prompt', onchange: null });
        }
        return origQuery.call(this, permissionDesc);
      };
    }
  })();
`;

/**
 * Simulates realistic human-like mouse movement to a target element.
 * Uses Bezier curves with variable speed and micro-corrections.
 * @param {import('patchright-core').Page} page - Playwright page
 * @param {Object} target - { x, y } target coordinates
 * @param {Object} [options] - Movement options
 * @param {number} [options.steps=10] - Number of intermediate steps
 * @param {number} [options.minDuration=300] - Minimum duration in ms
 * @param {number} [options.maxDuration=1200] - Maximum duration in ms
 * @returns {Promise<void>}
 */
export async function humanLikeMouseMove(page, target, options = {}) {
  const { steps = 10, minDuration = 300, maxDuration = 1200 } = options;

  // Get current mouse position (approximate from viewport center)
  const viewport = page.viewportSize() || { width: 1280, height: 720 };
  const startX = viewport.width / 2 + (Math.random() - 0.5) * 100;
  const startY = viewport.height / 2 + (Math.random() - 0.5) * 100;

  // Generate Bezier curve control points for natural curve
  const controlX = startX + (target.x - startX) * (0.3 + Math.random() * 0.4);
  const controlY = startY + (target.y - startY) * (0.3 + Math.random() * 0.4);

  const duration = minDuration + Math.random() * (maxDuration - minDuration);
  const stepDuration = duration / steps;

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    // Quadratic Bezier curve
    const x = (1 - t) ** 2 * startX + 2 * (1 - t) * t * controlX + t ** 2 * target.x;
    const y = (1 - t) ** 2 * startY + 2 * (1 - t) * t * controlY + t ** 2 * target.y;

    // Add micro-jitter (human hand tremor)
    const jitterX = (Math.random() - 0.5) * 2;
    const jitterY = (Math.random() - 0.5) * 2;

    await page.mouse.move(x + jitterX, y + jitterY, { steps: 1 });
    await new Promise((r) =>
      setTimeout(r, stepDuration + (Math.random() - 0.5) * stepDuration * 0.3),
    );
  }
}

/**
 * Simulates realistic human-like scrolling.
 * @param {import('patchright-core').Page} page - Playwright page
 * @param {number} distance - Pixels to scroll (positive = down)
 * @param {Object} [options] - Scroll options
 * @param {number} [options.steps=5] - Number of scroll increments
 * @param {number} [options.minDuration=400] - Minimum duration in ms
 * @param {number} [options.maxDuration=1500] - Maximum duration in ms
 * @returns {Promise<void>}
 */
export async function humanLikeScroll(page, distance, options = {}) {
  const { steps = 5, minDuration = 400, maxDuration = 1500 } = options;
  const direction = distance > 0 ? 1 : -1;
  const stepDistance = Math.abs(distance) / steps;
  const duration = minDuration + Math.random() * (maxDuration - minDuration);
  const stepDuration = duration / steps;

  for (let i = 0; i < steps; i++) {
    // Variable step size (humans don't scroll in perfectly equal increments)
    const variance = stepDistance * 0.3;
    const actualStep = stepDistance + (Math.random() - 0.5) * 2 * variance;
    await page.mouse.wheel(0, actualStep * direction);
    await new Promise((r) =>
      setTimeout(r, stepDuration + (Math.random() - 0.5) * stepDuration * 0.4),
    );
  }

  // Final settle pause
  await new Promise((r) => setTimeout(r, 100 + Math.random() * 300));
}

/**
 * Simulates realistic human-like typing with variable speed and occasional corrections.
 * @param {import('patchright-core').Page} page - Playwright page
 * @param {string} selector - Element selector to type into
 * @param {string} text - Text to type
 * @param {Object} [options] - Typing options
 * @param {number} [options.minDelay=50] - Minimum delay between keystrokes (ms)
 * @param {number} [options.maxDelay=250] - Maximum delay between keystrokes (ms)
 * @param {number} [options.errorRate=0.02] - Probability of typo + correction
 * @returns {Promise<void>}
 */
export async function humanLikeType(page, selector, text, options = {}) {
  const { minDelay = 50, maxDelay = 250, errorRate = 0.02 } = options;

  await page.click(selector);
  await new Promise((r) => setTimeout(r, 50 + Math.random() * 100));

  for (let i = 0; i < text.length; i++) {
    const char = text[i];

    // Occasional typo + correction
    if (Math.random() < errorRate && i < text.length - 1) {
      const wrongChar = String.fromCharCode(char.charCodeAt(0) + (Math.random() > 0.5 ? 1 : -1));
      await page.keyboard.type(wrongChar, {
        delay: minDelay + Math.random() * (maxDelay - minDelay),
      });
      await new Promise((r) => setTimeout(r, 50 + Math.random() * 100));
      await page.keyboard.press('Backspace');
      await new Promise((r) => setTimeout(r, 50 + Math.random() * 100));
    }

    await page.keyboard.type(char, { delay: minDelay + Math.random() * (maxDelay - minDelay) });

    // Occasional longer pause (thinking)
    if (Math.random() < 0.05) {
      await new Promise((r) => setTimeout(r, 200 + Math.random() * 500));
    }
  }
}
