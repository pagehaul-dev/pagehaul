// SPDX-License-Identifier: MIT
// Shared lazy dependency loaders — loaded once, shared across modules.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

let _cheerio = null;
export function getCheerio() {
  return _cheerio || (_cheerio = require('cheerio'));
}

// ponytail: static synthetic base; real-URL threading rejected (2 signatures + 5 call
// sites for zero added safety — DOMPurify never rewrites href attributes, nothing
// reads el.href post-sanitize; verified 2026-09-14).
// why: a bare Window bases every happy-dom document at about:blank (non-hierarchical)
// — relative-href resolution anywhere in the parse/sanitize pipeline throws
// ERR_INVALID_URL (F17, aljazeera --format=html, v4 campaign; .invalid TLD
// guarantees no accidental fetch target).
let _domPurify = null;
export function getDomPurify() {
  if (!_domPurify) {
    const { Window } = require('happy-dom');
    const DOMPurify = require('dompurify');
    _domPurify = DOMPurify(new Window({ url: 'https://pagehaul.invalid/' }));
  }
  return _domPurify;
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
