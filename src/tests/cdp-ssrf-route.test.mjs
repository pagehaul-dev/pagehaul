// SPDX-License-Identifier: MIT
// why: campaign v4 (2026-09-14, F23) — cdp.mjs destructured { default: browserModule }
// from browser.mjs, which has NO default export, so browserModule was undefined and
// browserModule._setupSsrfRoute(ctx) threw TypeError on the SSRF-route line for any
// CDP connection with ≥1 existing context — the security feature crashed instead of
// applying. Source-text asserts are the mock-free surrogate chosen for this file
// (deliberately, not because mock.module is unavailable — it IS available under
// the sanctioned runner): they pin the import shape the route behavior depends on.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

describe('CDP SSRF route import contract (F23)', () => {
  it('browser.mjs exports _setupSsrfRoute as a named export with no default', async () => {
    const mod = await import('../lib/browser.mjs');
    assert.equal(mod.default, undefined);
    assert.equal(typeof mod._setupSsrfRoute, 'function');
  });

  it('cdp.mjs imports _setupSsrfRoute by name, never a nonexistent default', () => {
    // whitespace-flattened: the destructure wraps lines — pin the shape, not the wrap
    const flat = readFileSync(new URL('../lib/cdp.mjs', import.meta.url), 'utf8').replace(
      /\s+/g,
      ' ',
    );
    assert.ok(
      /\{[^}]*_setupSsrfRoute[^}]*\} = await import\('\.\/browser\.mjs'\)/.test(flat),
      'cdp.mjs must destructure the named export _setupSsrfRoute from browser.mjs',
    );
    assert.ok(
      !flat.includes('default: browserModule'),
      'cdp.mjs must not destructure a default export browser.mjs does not provide (F23 regression)',
    );
  });

  it('cdp.mjs calls _setupSsrfRoute directly on each existing context', () => {
    const src = readFileSync(new URL('../lib/cdp.mjs', import.meta.url), 'utf8');
    assert.ok(
      src.includes('await _setupSsrfRoute(ctx);'),
      'route setup must call the imported function directly, not through a module object',
    );
  });

  it('cdp.mjs registers the SSRF route on future contexts (Phase 0.3)', () => {
    // context.route is context-level — the real gap is contexts created AFTER connect
    // (runScrape's fallback newContext()). Source-inspection is the mock-free surrogate
    // for the wiring: firing it needs a real CDP browser (mock.module unavailable here).
    const src = readFileSync(new URL('../lib/cdp.mjs', import.meta.url), 'utf8');
    assert.ok(
      src.includes("browser.on('context'"),
      'cdp.mjs must apply the SSRF route to future contexts via browser.on(context)',
    );
    assert.ok(
      src.includes('_setupSsrfRoute(newCtx)'),
      'the future-context handler must call _setupSsrfRoute on the new context',
    );
  });
});
