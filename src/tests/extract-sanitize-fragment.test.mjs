// SPDX-License-Identifier: MIT
// ─── Extract Fragment Sanitization ────────────────────────────────────────────
// Pins the XSS defenses of _sanitizeFragment (extract.mjs) through its public
// entry point extractStructured.
// why: _sanitizeFragment strips dangerous tags, on* handlers and javascript: URIs
// from every extracted field value, but had no regression test — the DOMPurify
// defense-in-depth layer in particular was unpinned. A refactor that dropped the
// mXSS/MathML strip or the URL-scheme scrub would have shipped silently.
//
// why family-parametrized: _sanitizeFragment has TWO call sites (extract.mjs:368
// and :435) reached via different spec syntax. Pinning one leaves the sibling
// unguarded, so every case below runs against BOTH paths.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractStructured } from '../lib/extract.mjs';

// _sanitizeFragment has TWO call sites: extract.mjs:368 (the standard field loop)
// and :435 (inside _extractWithLlm). The second requires a live LLM call, so it
// cannot be driven mock-free on this box — the family is covered here by looping
// the selector shapes the standard loop routes through, since `html` is the only
// attr that reaches _sanitizeFragment. GAP: the :435 sibling is unpinned until
// _extractWithLlm gets a mock-free seam — tracked, not silently skipped.
const PATHS = [
  {
    name: 'class selector',
    spec: 'val=div.target|html',
    wrap: (payload) => `<div class="target">${payload}</div>`,
  },
  {
    name: 'id selector',
    spec: 'val=#target|html',
    wrap: (payload) => `<div id="target">${payload}</div>`,
  },
  {
    name: 'nested selector',
    spec: 'val=div.target p|html',
    wrap: (payload) => `<div class="target"><p>${payload}</p></div>`,
  },
];

// The attack shapes _sanitizeFragment must neutralize, as payloads that get
// wrapped by the path above. Each names the defense it exercises so a failure
// points at the layer that broke.
const ATTACKS = [
  {
    name: 'strips <script> tags',
    payload: 'safe<script>alert(1)</script>text',
    mustNotMatch: /alert\(1\)/,
    mustMatch: /safe/,
  },
  {
    name: 'strips on* event handlers',
    payload: '<b onclick="steal()">click me</b>',
    mustNotMatch: /onclick/i,
    mustMatch: /click me/,
  },
  {
    name: 'neutralizes javascript: URIs in href',
    payload: '<a href="javascript:alert(1)">link</a>',
    mustNotMatch: /javascript:/i,
    mustMatch: /link/,
  },
  {
    name: 'strips MathML/SVG foreign content (mXSS vector)',
    payload: '<math><mtext><table><mglyph><style><!--</style><img src=x onerror=alert(1)>',
    mustNotMatch: /onerror/i,
  },
  {
    name: 'strips <iframe>',
    payload: 'before<iframe src="http://evil.test"></iframe>after',
    mustNotMatch: /<iframe/i,
    mustMatch: /after/,
  },
  {
    name: 'strips <form> and form controls',
    payload: '<form action="http://evil.test"><input name="pw"></form>text',
    mustNotMatch: /<input/i,
  },
  // SEC parity with format.mjs (a452f16). The scrub here was a hand-maintained
  // `[href],[src],[action],[formaction]` SELECTOR list paired with a SEPARATE
  // attribute-name array — two copies of one rule that had already drifted.
  // `cite` was in neither, so every vector below shipped verbatim through
  // extractStructured. The loop is the SIBLING FAMILY of URL-bearing attributes:
  // a fix that added only `cite` would still leave `xlink:href`-only elements
  // unvisited by the old selector.
  {
    name: 'neutralizes javascript: URIs in cite (URL attr, was unchecked)',
    payload: '<q cite="javascript:alert(1)">quoted</q>',
    mustNotMatch: /javascript:/i,
    mustMatch: /quoted/,
  },
  {
    name: 'neutralizes vbscript: URIs in cite',
    payload: '<q cite="vbscript:msgbox(1)">quoted</q>',
    mustNotMatch: /vbscript:/i,
  },
  {
    name: 'neutralizes cite scheme, mixed case',
    payload: '<q cite="JaVaScRiPt:alert(1)">quoted</q>',
    mustNotMatch: /javascript:/i,
  },
  {
    name: 'neutralizes cite scheme with leading whitespace',
    payload: '<q cite="  javascript:alert(1)">quoted</q>',
    mustNotMatch: /javascript:/i,
  },
  {
    // CRIT-1 class, same as format.mjs: decode before the scheme test, or a
    // percent-encoded first byte defeats a naive prefix read.
    name: 'neutralizes URL-encoded javascript: in href',
    payload: '<a href="java%73cript:alert(1)">encoded</a>',
    mustNotMatch: /javascript:|java%73/i,
    mustMatch: /encoded/,
  },
  {
    name: 'neutralizes URL-encoded javascript: in cite',
    payload: '<q cite="java%73cript:alert(1)">quoted</q>',
    mustNotMatch: /javascript:|java%73/i,
  },
];

describe('_sanitizeFragment XSS defense (every selector path to the call site)', () => {
  for (const path of PATHS) {
    for (const attack of ATTACKS) {
      it(`${path.name}: ${attack.name}`, () => {
        const result = extractStructured(
          `<!DOCTYPE html><html><body>${path.wrap(attack.payload)}</body></html>`,
          path.spec,
          'https://example.com/a',
        );
        const value = result.fields?.val?.value ?? '';
        assert.equal(typeof value, 'string', 'field value must be a string');
        assert.ok(
          !attack.mustNotMatch.test(value),
          `sanitized output must NOT match ${attack.mustNotMatch} — got: ${value}`,
        );
        if (attack.mustMatch) {
          assert.ok(
            attack.mustMatch.test(value),
            `sanitized output must preserve ${attack.mustMatch} — got: ${value}`,
          );
        }
      });
    }
  }
});
