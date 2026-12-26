// SPDX-License-Identifier: MIT
// ─── isBlocked must answer for every IPv4-mapped spelling, never throw ───────
// Regression: the IPv4-mapped branch did `ip.slice(7)` and handed the result
// straight to net.SocketAddress({family:'ipv4'}). That works only for the DOTTED
// spelling. The hex spelling — the other legal way to write a mapped address —
// reached net.SocketAddress as `a9fe:a9fe` and threw ERR_INVALID_ADDRESS.
//
// A security primitive that throws is not fail-closed. config.mjs:75 wraps the
// call in `catch {}` whose comment reads any throw as "not SSRF risk — keep the
// proxy", so the throw flowed straight into a fail-OPEN default.
//
// Measured before the fix (controls green, harness valid):
//   ::ffff:169.254.169.254  dotted IMDS   -> true
//   ::ffff:8.8.8.8          dotted public -> false
//   ::ffff:a9fe:a9fe        HEX   IMDS     -> THROWS ERR_INVALID_ADDRESS
//   ::ffff:7f00:1           HEX   loopback -> THROWS ERR_INVALID_ADDRESS
//   ::FFFF:5DB8:D822        HEX   public   -> THROWS ERR_INVALID_ADDRESS
//
// The governing invariant: the two spellings of ONE address must give the SAME
// answer. That is asserted pairwise rather than by hardcoding expected values,
// so adding an address to the family cannot require editing the expectation.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isBlocked } from '../lib/ssrf.mjs';

/** Dotted quad -> the hex spelling of the same address (RFC 4291 ::ffff:0:0/96). */
function toHexSpelling(v4) {
  const [a, b, c, d] = v4.split('.').map(Number);
  const hi = ((a << 8) | b).toString(16);
  const lo = ((c << 8) | d).toString(16);
  return `::ffff:${hi}:${lo}`;
}

/**
 * Every mapped address, in both spellings. Both a blocked and an ALLOWED target
 * are required: a pin with only blocked targets passes on a blanket `return true`,
 * which is the over-block this fix must not introduce.
 */
const MAPPED = [
  ['127.0.0.1', true, 'ipv4 loopback'],
  ['10.0.0.1', true, 'rfc1918 private'],
  ['192.168.1.1', true, 'rfc1918 private'],
  ['169.254.169.254', true, 'aws imds link-local'],
  ['0.0.0.0', true, 'unspecified'],
  ['8.8.8.8', false, 'public dns'],
  ['93.184.216.34', false, 'public web'],
];

describe('T10 — isBlocked answers for every IPv4-mapped spelling', () => {
  for (const [v4, expected, label] of MAPPED) {
    it(`hex spelling of ${v4} gives the same answer as dotted (${label})`, () => {
      const dotted = `::ffff:${v4}`;
      const hex = toHexSpelling(v4);

      // Asserted separately from the comparison below so a throw names itself
      // instead of surfacing as a generic assertion failure.
      assert.equal(isBlocked(dotted, 6), expected, `${dotted} (${label}) — dotted form`);
      assert.equal(
        isBlocked(hex, 6),
        expected,
        `${hex} (${label}) — hex form; the two spellings must agree`,
      );
    });
  }

  it('accepts the uppercase hex spelling', () => {
    // why: `ip.toLowerCase().startsWith('::ffff:')` guards the PREFIX, but the tail is
    // sliced from the ORIGINAL string, so an uppercase tail reaches the parser
    // un-lowercased. The ALLOWED assertion is the one that carries weight: a
    // case-sensitive hextet test makes the tail unparseable, which fails CLOSED to
    // `true` — so an uppercase PRIVATE address still "passes" while the parser is
    // broken. Only a public uppercase address distinguishes parsed from fail-closed.
    //
    // 93.184.216.34 -> 5DB8:D822. These hextets MUST contain letters; an all-digit
    // spelling like ::FFFF:0808:0808 is case-invariant and cannot fail here at all.
    assert.equal(
      isBlocked('::FFFF:5DB8:D822', 6),
      false,
      'uppercase hex public address over-blocked',
    );
    assert.equal(isBlocked('::FFFF:A9FE:A9FE', 6), true, 'uppercase mapped IMDS not blocked');
    assert.equal(isBlocked('::FfFf:A00:1', 6), true, 'mixed-case hex private not blocked');
  });

  // why these shapes: each is a mapped address whose tail is not an IPv4 at all.
  // Every one of them used to reach net.SocketAddress and throw. Fail-closed means
  // they all answer `true` — none of them may throw.
  const MALFORMED = [
    ['::ffff:', 'empty tail'],
    ['::ffff:zz', 'non-hex tail'],
    ['::ffff:999.1.1.1', 'out-of-range octet — passes the shape regex, fails the range check'],
    ['::ffff:1:2:3', 'three hextets, not an IPv4 pair'],
    ['::ffff:12345:1', 'five hex digits — not a hextet'],
    ['::ffff:7f000001', 'single 8-digit group — the RFC 6052 shape is two hextets'],
  ];
  for (const [addr, why] of MALFORMED) {
    it(`fails CLOSED on ${addr} (${why})`, () => {
      assert.equal(
        isBlocked(addr, 6),
        true,
        `${addr} must be blocked — an unparseable mapped address is not trustworthy`,
      );
    });
  }

  it('does not change behaviour for well-formed dotted input', () => {
    // why explicit: the fix routes the dotted path through a parser. Scope boundary
    // says dotted behaviour must not move; this pins it from the outside.
    assert.equal(isBlocked('::ffff:127.0.0.1', 6), true);
    assert.equal(isBlocked('::ffff:8.8.8.8', 6), false);
    assert.equal(isBlocked('::ffff:169.254.169.254', 6), true);
  });

  it('leaves non-mapped families untouched', () => {
    // why: normalizeMappedV6 sits in the mapped branch only. A wider edit would
    // silently change native IPv6 or plain IPv4 classification.
    assert.equal(isBlocked('::1', 6), true, 'ipv6 loopback');
    assert.equal(isBlocked('2001:db8::1', 6), true, 'ipv6 documentation range now blocked');
    assert.equal(isBlocked('2606:4700::1', 6), false, 'public IPv6 control not blocked');
    assert.equal(isBlocked('127.0.0.1', 4), true, 'ipv4 loopback');
    assert.equal(isBlocked('8.8.8.8', 4), false, 'ipv4 public');
  });

  it('blocks the RFC 3849 documentation prefix 2001:db8::/32 at its boundaries', () => {
    // why: each side of /32 must classify independently — one boundary case would
    // pass on a wrong prefix length (/48 or /64 misclassify the far edge).
    assert.equal(
      isBlocked('2001:db7:ffff:ffff:ffff:ffff:ffff:ffff', 6),
      false,
      'just below 2001:db8::/32 not blocked',
    );
    assert.equal(isBlocked('2001:db8::1', 6), true, '2001:db8::1 blocked');
    assert.equal(
      isBlocked('2001:db8:ffff:ffff:ffff:ffff:ffff:ffff', 6),
      true,
      'top of 2001:db8::/32 blocked',
    );
    assert.equal(isBlocked('2001:db9::1', 6), false, 'just above 2001:db8::/32 not blocked');
    assert.equal(isBlocked('2606:4700::1', 6), false, 'public IPv6 control not blocked');
  });
});
