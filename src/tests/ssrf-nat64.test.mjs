// SPDX-License-Identifier: MIT
// ─── NAT64 prefixes must be blocked ──────────────────────────────────────────
// Regression: `64:ff9b::/96` (RFC 6052, well-known prefix) and `64:ff9b:1::/48`
// (RFC 8215, local-use) were absent from BLOCK_LIST_V6. Both embed an IPv4 address
// in the low 32 bits, so a NAT64 address reaching a private or link-local IPv4 target
// sailed straight past isBlocked().
//
// Measured before the fix, with controls that fire:
//   6to4   2002:7f00:1::      embedding 127.0.0.1        -> blocked=true
//   teredo 2001:0:7f00:1::    embedding 127.0.0.1        -> blocked=true
//   NAT64  64:ff9b::7f00:1    embedding 127.0.0.1        -> blocked=FALSE  <- the gap
//   NAT64  64:ff9b::a9fe:a9fe embedding 169.254.169.254 -> blocked=FALSE  <- AWS IMDS
//
// The asymmetry is the bug: the two existing tunneling prefixes embed IPv4 and are
// handled; NAT64 embeds IPv4 identically and was missed.
//
// SCOPE BOUNDARY: only the two standardized prefixes are blocked. `64::/16` also
// contains unrelated allocations (e.g. 6400::/16 reserved, 64:ff9b:1::/48 is ours)
// — blocking all of 64::/16 would over-block. The controls below pin that.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isBlocked } from '../lib/ssrf.mjs';

// why loop: NAT64 embeds IPv4 in the low 32 bits, so each distinct EMBEDDED target
// must independently be caught. One case would pass even if the check only matched a
// single byte pattern.
const EMBEDDED = [
  ['127.0.0.1', 'loopback'],
  ['10.0.0.1', 'rfc1918 private'],
  ['192.168.1.1', 'rfc1918 private'],
  ['169.254.169.254', 'aws imds link-local'],
];

describe('T9 — NAT64 prefixes (RFC 6052 / RFC 8215)', () => {
  for (const [v4, label] of EMBEDDED) {
    it(`blocks 64:ff9b::/96 embedding ${v4} (${label})`, () => {
      // RFC 6052 §2.2: the IPv4 address occupies the low 32 bits of the well-known
      // prefix, so 127.0.0.1 becomes ::7f00:1 — i.e. TWO hextets, not one 8-digit
      // group. Joining all four octets into a single group yields an invalid IPv6
      // literal, which throws rather than testing anything.
      const octets = v4.split('.').map((o) => Number(o).toString(16).padStart(2, '0'));
      const addr = `64:ff9b::${octets[2]}${octets[3]}:${octets[0]}${octets[1]}`;
      assert.equal(
        isBlocked(addr, 6),
        true,
        `NAT64 ${addr} embeds ${v4} but isBlocked() said false — RFC 6052 prefix not covered`,
      );
    });
  }

  it('blocks the RFC 8215 local-use prefix embedding 127.0.0.1', () => {
    assert.equal(isBlocked('64:ff9b:1::7f00:1', 6), true, 'RFC 8215 64:ff9b:1::/48 not covered');
  });

  it('blocks the AWS IMDS address through NAT64', () => {
    // 169.254.169.254 -> a9fe:a9fe. Cloud metadata via NAT64 is the highest-value
    // target of this gap, since it is reachable from a NAT64-capable network without
    // any IPv4 route of its own.
    assert.equal(isBlocked('64:ff9b::a9fe:a9fe', 6), true, 'NAT64 to IMDS not blocked');
  });

  // why these controls: the fix adds subnets to a shared BlockList. A wrong prefix
  // length would over-block and take out unrelated IPv6 traffic — a security fix that
  // breaks working code. These pin the boundary from the other side.
  const ALLOWED = [
    ['6400::1', 'reserved 6400::/16, outside both NAT64 prefixes'],
    ['64:abcd::1', 'unallocated under 64::/16'],
    ['2001:db8::1', 'documentation prefix'],
    ['2606:4700::1', 'public IPv6'],
  ];
  for (const [addr, why] of ALLOWED) {
    it(`still allows ${addr} (${why})`, () => {
      assert.equal(
        isBlocked(addr, 6),
        false,
        `${addr} must not be blocked — over-blocking regression`,
      );
    });
  }

  it('still blocks the pre-existing tunneling prefixes', () => {
    // why: the fix must not displace 6to4/Teredo coverage. A shared BlockList edited
    // carelessly is exactly where a working entry gets lost.
    assert.equal(isBlocked('2002:7f00:1::', 6), true, '6to4 coverage regressed');
    assert.equal(isBlocked('2001:0:7f00:1::', 6), true, 'teredo coverage regressed');
    assert.equal(isBlocked('::1', 6), true, 'ipv6 loopback coverage regressed');
  });
});
