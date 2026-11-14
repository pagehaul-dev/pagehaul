// SPDX-License-Identifier: MIT
// ─── Sanitizer Family ─────────────────────────────────────────────────────────
// Pins BOTH HTML sanitizers in one family loop: format.mjs's allowlist
// (`cleanHtmlFrom$`) and extract.mjs's denylist (`_sanitizeFragment`).
//
// why a family pin and not per-module tests: the two diverged, and the divergence
// is the defect. extract.mjs shipped `<base href>`, `<link rel=stylesheet>`, `style=`,
// `data-*` and `target="_blank"` — everything format.mjs strips — because its rules
// were a hand-kept SUBSET of format.mjs's, and a hand-kept subset is a copy that
// drifts. This test loops both entry points so the next drift is a RED line here
// rather than a finding in review.
//
// why NESTED payloads: under happy-dom, DOMPurify enforces NEITHER ALLOWED_TAGS NOR
// ALLOWED_ATTR on input nested >=2 deep. A depth-1 payload is discarded by happy-dom
// rather than sanitized, so it would pass for the wrong reason. Every payload below is
// wrapped to production depth (html > body > div.t > payload).
//
// why the controls: a family loop with only failing arms cannot distinguish "the fix
// worked" from "the assertion is broken". Every case that is GREEN today carries a
// sibling case that must go RED when the fix lands, so the mutation proof is meaningful.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanHtml } from '../lib/format.mjs';
import { extractStructured } from '../lib/extract.mjs';

const wrap = (payload) =>
  `<!DOCTYPE html><html><head><title>t</title></head><body><div class="t">${payload}</div></body></html>`;

const TARGETS = [
  {
    name: 'format.mjs cleanHtmlFrom$',
    run: (payload) => cleanHtml(wrap(payload)),
  },
  {
    name: 'extract.mjs _sanitizeFragment',
    run: (payload) =>
      extractStructured(wrap(payload), 'val=div.t|html', 'https://example.com/a').fields?.val
        ?.value ?? '',
  },
];

// `strip` = forbidden in BOTH sanitizers (a shared control, or a hole in one of them).
// `unwrap` = the payload must survive with its TEXT intact — proving the assertion is not
// passing because the sanitizer returned an empty string.
const CASES = [
  // ── Controls: GREEN in both today. These make the loop meaningful. ──────────────
  ['<script> stripped', 'safe<script>alert(1)</script>text', { strip: /alert\(1\)/ }, /safe/],
  ['on* handler stripped', '<b onclick="steal()">click me</b>', { strip: /onclick/i }, /click me/],
  [
    'javascript: URI stripped from href',
    '<a href="javascript:alert(1)">link</a>',
    { strip: /javascript:/i },
    /link/,
  ],
  [
    'javascript: URI stripped from cite',
    '<q cite="javascript:alert(1)">quoted</q>',
    { strip: /javascript:/i },
    /quoted/,
  ],
  [
    'URL-encoded javascript: stripped',
    '<a href="java%73cript:alert(1)">enc</a>',
    { strip: /javascript:|java%73/i },
    /enc/,
  ],

  // ── Holes: GREEN in format.mjs, RED in extract.mjs today. ──────────────────────
  // <base> hijacks relative-URL resolution for the whole host document a fragment is
  // pasted into. format.mjs:44 in xss-advanced.test.mjs already calls this "the live
  // defect" for --format=html; extract.mjs had no equivalent.
  ['<base href> stripped', '<base href="https://evil.example/">text', { strip: /<base/i }, /text/],
  [
    '<link rel=stylesheet> stripped',
    '<link rel="stylesheet" href="https://evil.example/x.css">text',
    { strip: /<link/i },
    /text/,
  ],
  [
    'style attribute stripped',
    '<p style="width:expression(alert(1))">styled</p>',
    { strip: /style=/i },
    /styled/,
  ],
  [
    'display:none content removed (Pass 4)',
    '<div style="display:none">Hidden</div><p>Visible</p>',
    { strip: /display:none/i },
    /Visible/,
  ],
  [
    'visibility:hidden content removed (Pass 4)',
    '<div style="visibility:hidden">Hidden</div><p>Visible</p>',
    { strip: /visibility:hidden/i },
    /Visible/,
  ],
  [
    'aria-hidden content removed (Pass 4)',
    '<div aria-hidden="true">Hidden</div><p>Visible</p>',
    { strip: /aria-hidden/i },
    /Visible/,
  ],
  [
    'data-* attribute stripped (ALLOW_DATA_ATTR:false)',
    '<p data-x="1">data</p>',
    { strip: /data-x/i },
    /data/,
  ],
  [
    'non-allowlisted tag unwrapped, text kept',
    '<marquee>inner text</marquee>',
    { strip: /<marquee/i },
    /inner text/,
  ],
];

// `target="_blank"` gets its own case: the requirement is not a forbidden token but a
// FORCED attribute, so it does not fit the strip/unwrap shape above.
describe('sanitizer family: every target="_blank" gains rel=noopener', () => {
  for (const target of TARGETS) {
    it(`${target.name}: forces noopener, and not on _self`, () => {
      const blank = target.run('<a href="/x" target="_blank">t</a>');
      assert.ok(
        /rel="[^"]*noopener/.test(blank),
        `target="_blank" must force rel=noopener — a live window.opener lets the opened ` +
          `page redirect the opener tab.\n  output: ${blank}`,
      );
      const self = target.run('<a href="/x" target="_self">t</a>');
      assert.ok(
        !/noopener/.test(self),
        `target="_self" must not gain a forced rel.\n  output: ${self}`,
      );
    });
  }
});

describe('sanitizer family: shared and divergent behaviour', () => {
  for (const target of TARGETS) {
    for (const [label, payload, { strip }, keep] of CASES) {
      it(`${target.name}: ${label}`, () => {
        const out = target.run(payload);
        assert.equal(typeof out, 'string', 'sanitizer must return a string');
        assert.ok(!strip.test(out), `${label}: ${strip} survived — output: ${out}`);
        assert.ok(
          keep.test(out),
          `${label}: content ${keep} must be PRESERVED — an assertion that passes because ` +
            `the sanitizer returned an empty string proves nothing. output: ${out}`,
        );
      });
    }
  }

  // ── The deliberate divergence. Pinned as a PAIRED assertion so it cannot move ────
  // why paired: a one-sided test ("extract keeps data:") would still pass if format
  // silently started keeping it too, collapsing the divergence into a bug in the other
  // direction. Each arm names the other callsite in its `why:`.
  describe('data: URIs — the two sanitizers deliberately differ', () => {
    const DATA_IMG = '<img src="data:image/png;base64,iVBORw0KGgo=" alt="px">';

    it('format.mjs strips data: from URL attributes', () => {
      // why strict: --format=html output is a standalone artifact a human opens, so a
      // data: URI there is attacker-controlled content with no reason to survive.
      const out = cleanHtml(wrap(DATA_IMG));
      assert.ok(!/data:/i.test(out), `--format=html must strip data: URIs.\n  output: ${out}`);
    });

    it('extract.mjs KEEPS data: image URIs in fragments', () => {
      // why permissive: capture is extract's entire job. Stripping data: here would
      // delete inline images, base64 QR codes and inline SVG from every page that has
      // them — a silent content-loss regression for the tool's primary use case.
      // NOTE the accepted residual, or a future reader will "fix" this back:
      // `<a href="data:text/html,…">` survives in extracted fragments.
      const out = extractStructured(wrap(DATA_IMG), 'val=div.t|html', 'https://example.com/a')
        .fields?.val?.value;
      assert.match(
        out,
        /data:image\/png;base64/,
        `extract must preserve inline data: images.\n  output: ${out}`,
      );
    });
  });
});
