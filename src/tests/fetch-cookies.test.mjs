// SPDX-License-Identifier: MIT
// ─── Cookie jar security pins (host keying) ──────────────────────
// Pins setCookies/getCookies host keying and injection guards:
//   * cookies are keyed by the request host and never leak across origins
//   * a `Domain` attribute that doesn't exactly match the request host
//     (mismatched or superdomain) is dropped, never keyed elsewhere
//   * CR/LF in a Set-Cookie header is blocked (header injection)
// Secure-over-HTTP gating is intentionally NOT pinned here: setCookies has no
// transport-scheme input (callers pass only domain + headers + jar), so
// rejecting Secure cookies over HTTP requires threading the scheme through
// fetch-light.mjs/fetch-ultralight.mjs — out of scope for this file alone.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setCookies, getCookies } from '../lib/fetch-cookies.mjs';

describe('fetch-cookies host keying + injection guards', () => {
  it('keys cookies by request host, no cross-origin leak', () => {
    const jar = new Map();
    setCookies('a.example.com', ['session=aaa'], jar);
    setCookies('b.example.com', ['session=bbb'], jar);
    assert.equal(getCookies('a.example.com', jar), 'session=aaa');
    assert.equal(getCookies('b.example.com', jar), 'session=bbb');
    assert.equal(getCookies('other.com', jar), null);
  });

  it('blocks CR/LF header injection in a Set-Cookie value', () => {
    const jar = new Map();
    setCookies('example.com', ['ok=1', 'bad=x\r\nInjected: y', 'also\r\n=bad'], jar);
    const out = getCookies('example.com', jar);
    assert.equal(out, 'ok=1');
    assert.ok(!/[\r\n]/.test(out));
    assert.ok(!/Injected/.test(out));
  });

  it('rejects a mismatched Domain attribute', () => {
    const jar = new Map();
    setCookies('example.com', ['sess=abc; Domain=evil.com', 'ok=1'], jar);
    const out = getCookies('example.com', jar);
    assert.equal(out, 'ok=1');
    assert.ok(!/sess/.test(out));
  });

  it('rejects a superdomain Domain attribute', () => {
    const jar = new Map();
    setCookies('sub.example.com', ['sess=abc; Domain=example.com', 'ok=1'], jar);
    const out = getCookies('sub.example.com', jar);
    assert.equal(out, 'ok=1');
    assert.ok(!/sess/.test(out));
  });

  it('accepts a Domain attribute that exactly matches the request host', () => {
    const jar = new Map();
    setCookies('example.com', ['sess=abc; Domain=example.com', 'ok=1'], jar);
    assert.equal(getCookies('example.com', jar), 'sess=abc; ok=1');
  });
});
