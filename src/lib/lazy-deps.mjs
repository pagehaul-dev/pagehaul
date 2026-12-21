// SPDX-License-Identifier: MIT
// Shared lazy dependency loaders — loaded once, shared across modules.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

let _cheerio = null;
export function getCheerio() {
  return _cheerio || (_cheerio = require('cheerio'));
}

// Sanitize unpaired UTF-16 surrogates to U+FFFD before handing HTML to
// cheerio/parse5. parse5 < 8.1.1 throws RangeError on lone surrogates
// (GHSA-wp8c-jm64-5g84). One shared guard covers every cheerio.load() call
// site and also shields downstream `npx` consumers whose lockfile overrides
// do not propagate, since overrides only affect CI/lockfile resolution.
// Valid surrogate pairs (e.g. emoji) are left untouched; only lone surrogates
// become U+FFFD, matching HTML5/UTF-8 replacement behavior.
// NOTE: the negative lookbehind MUST precede [\uDC00-\uDFFF]. If it follows
// the consumed low surrogate, V8 evaluates it against the wrong position and
// matches valid surrogate pairs (emoji), stripping them. Lookahead after the
// high surrogate is safe because it inspects the next, still-unconsumed char.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
export function loadHtml(html) {
  return getCheerio().load(html.replace(LONE_SURROGATE, () => '\uFFFD'));
}

// ponytail: one `require` per getter, not a shared module object. `require` caches on
// its own, so a second call is a lookup — an extra `_undici` module holder would buy
// nothing and give the two getters two names for one dependency.
// why lazy: undici is 110 modules / ~26MB RSS. fetch.mjs loaded it at IMPORT time via
// a static `import { Agent } from 'undici'` AND a top-level `require('undici')` for
// ProxyAgent, so `pagehaul --version` and every unpinned fetch paid the whole cost for a
// dispatcher only the pinned/proxy paths use. Both are gone; these getters are the only
// require sites now.
// why throw-on-use, not a soft null: `_getProxyAgent` already did `new ProxyAgent(...)`,
// which throws when undici is absent. The old top-level try/catch only deferred that
// crash from import time to first use. Behaviour is unchanged — the load is not.
let _undiciAgent = null;
export function getUndiciAgent() {
  return (_undiciAgent ??= require('undici').Agent);
}

let _undiciProxyAgent = null;
export function getUndiciProxyAgent() {
  return (_undiciProxyAgent ??= require('undici').ProxyAgent);
}

// why lazy: impit is a native module and its prebuilds are per-platform. impit's own
// optionalDependencies cover 8 napi targets — darwin/win32/linux x4 — and ZERO android,
// but npm SKIPS a missing optional dep instead of failing, so a Termux `npm install`
// succeeds and the failure only surfaces at import time. A static `import { Impit }` in
// fetch.mjs made that a process-wide startup death: all three entry points (CLI, HTTP,
// MCP) died at module load, `pagehaul --version` included. Loading on use keeps every
// entry point alive; fetch.mjs degrades to tier 1 when this returns null.
// why null-on-failure, not throw-on-use: the whole point is that tier 0 is optional. A
// throw here would reintroduce the crash one layer down. Pin:
// src/tests/impit-missing-binding.test.mjs (family loop over all 5 process shapes).
// why a `_impit !== undefined` sentinel, and not `??=` on a null: measured
// 2026-10-12, a module that THROWS during evaluation is never retained in
// Node's require cache — 4 failed `require()` calls entered the factory 4 times
// (/tmp counter probe). So without this latch a Termux user pays impit's full
// resolution cost on EVERY tier-0 request, and a 100-page crawl re-throws it 100
// times. `null` is a legitimately cached value here, so a falsy check cannot
// distinguish "not attempted yet" from "attempted and failed" — `undefined` can.
// `_impitLoadCount` exists only for the latch pin; it counts require ATTEMPTS,
// not factory entries, so the pin can prove the early-return holds.
let _impit;
let _impitLoadCount = 0;
export function getImpit() {
  if (_impit === undefined) {
    _impitLoadCount++;
    try {
      _impit = require('impit').Impit;
    } catch {
      _impit = null;
    }
  }
  return _impit;
}
export const _getImpitLoadCount = () => _impitLoadCount;
