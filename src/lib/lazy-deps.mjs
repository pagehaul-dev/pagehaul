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
