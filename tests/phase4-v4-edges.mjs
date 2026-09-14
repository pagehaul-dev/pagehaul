// SPDX-License-Identifier: MIT
// Phase 4 — edge URLs (campaign v4). Run:
//   PAGEHAUL_BIN=<bin> node tests/live-harness.mjs phase4 v4-edges tests/phase4-v4-edges.mjs
//
// Rulings baked into the oracles:
// - Redirect chain: httpbin /redirect/5's terminus is not pinned by the brief
//   ("final content"). The oracle is terminus-agnostic: 'Herman Melville' (the
//   /html terminus) OR 'origin' (a /get JSON body key) proves content arrived;
//   stderr tier logs alone can never satisfy it (they only carry the URL, so
//   grepping 'httpbin.org' would be a thin oracle). Size floor 300 chars.
// - 404 + dead-DNS rows: exit≠0 WITH the coded marker ([NOT_FOUND] pinned at
//   fetch.mjs:220, [DNS_LOOKUP_FAILED] thrown by validateUrl in ssrf.mjs) is
//   the pass-class per the brief/classifyFailure — bash exits 0 only when both
//   the non-zero exit and the marker are present.
// - UTF-8 row: markers probe-verified BEFORE the battery (1 live request,
//   2026-09-14): 'Unicode Demo' (ASCII identity) + 'kuːn' (U+02D0 IPA char —
//   multibyte survival end-to-end through markdown conversion). Task 11's
//   lesson: never guess oracles.
// - >1MB row is a MEASUREMENT row per the brief: truncation marker
//   'Content truncated at 1MB' (format.mjs PR5) OR legitimately <1MB output —
//   both outcomes recorded; the echo token carries the byte count. Only
//   >1MB-with-no-marker fails.
// - $SZ written WITHOUT braces: ${...} inside this JS template literal would
//   interpolate in JS, not bash (campaign battery lesson).
// - No ports/servers: pure CLI rows. /tmp/phv4-edge-*.out kept for Task 13
//   adjudication.
// - DNS row: '.invalid' TLD is guaranteed NXDOMAIN (RFC 2606) — deterministic.

export const tests = [
  {
    name: "CLI deep redirect chain — httpbin /redirect/5 lands on final content",
    feature: "edge-redirect",
    url: "https://httpbin.org/redirect/5",
    tier: "light",
    hardMs: 90_000,
    cmd: [
      "bash",
      "-c",
      `$BIN scrape https://httpbin.org/redirect/5 --tier=light --format=markdown > /tmp/phv4-edge-redirect.out 2>&1; RC=$?; [ $RC -eq 0 ] || exit 1; grep -q -e 'Herman Melville' -e 'origin' /tmp/phv4-edge-redirect.out || exit 1; SZ=$(wc -c < /tmp/phv4-edge-redirect.out); [ "$SZ" -gt 300 ] || exit 1; echo redirect_chain_ok`,
    ],
    expect: { substrings: ["redirect_chain_ok"] },
  },
  {
    name: "CLI 404 — httpbin /status/404 exits non-zero with coded NOT_FOUND",
    feature: "edge-404",
    url: "https://httpbin.org/status/404",
    tier: "light",
    hardMs: 60_000,
    cmd: [
      "bash",
      "-c",
      `$BIN scrape https://httpbin.org/status/404 --tier=light > /tmp/phv4-edge-404.out 2>&1; RC=$?; [ $RC -ne 0 ] || exit 1; grep -q 'NOT_FOUND' /tmp/phv4-edge-404.out || exit 1; echo notfound_coded_ok`,
    ],
    expect: { substrings: ["notfound_coded_ok"] },
  },
  {
    name: "CLI scheme-less arg — httpbin.org/html normalized and scraped",
    feature: "edge-schemeless",
    url: "httpbin.org/html",
    tier: "light",
    hardMs: 90_000,
    cmd: [
      "bash",
      "-c",
      `$BIN scrape httpbin.org/html --tier=light --format=markdown > /tmp/phv4-edge-schemeless.out 2>&1; RC=$?; [ $RC -eq 0 ] || exit 1; grep -q 'Herman Melville' /tmp/phv4-edge-schemeless.out || exit 1; echo schemeless_ok`,
    ],
    expect: { substrings: ["schemeless_ok"] },
  },
  {
    name: "CLI non-UTF8 — httpbin /encoding/utf8 multibyte survives to markdown",
    feature: "edge-utf8",
    url: "https://httpbin.org/encoding/utf8",
    tier: "light",
    hardMs: 90_000,
    cmd: [
      "bash",
      "-c",
      `$BIN scrape https://httpbin.org/encoding/utf8 --tier=light --format=markdown > /tmp/phv4-edge-utf8.out 2>&1; RC=$?; [ $RC -eq 0 ] || exit 1; grep -q 'Unicode Demo' /tmp/phv4-edge-utf8.out || exit 1; grep -q 'kuːn' /tmp/phv4-edge-utf8.out || exit 1; echo utf8_intact_ok`,
    ],
    expect: { substrings: ["utf8_intact_ok"] },
  },
  {
    name: "CLI >1MB page — wikipedia List_of_lists_of_lists (marker or legit <1MB)",
    feature: "edge-size",
    url: "https://en.wikipedia.org/wiki/List_of_lists_of_lists",
    tier: "light",
    hardMs: 120_000,
    cmd: [
      "bash",
      "-c",
      `$BIN scrape https://en.wikipedia.org/wiki/List_of_lists_of_lists --tier=light --format=markdown > /tmp/phv4-edge-1mb.out 2>&1; RC=$?; [ $RC -eq 0 ] || exit 1; SZ=$(wc -c < /tmp/phv4-edge-1mb.out); if grep -q 'Content truncated at 1MB' /tmp/phv4-edge-1mb.out; then echo truncated_over1mb_$SZ; elif [ "$SZ" -lt 1048576 ]; then echo under1mb_legit_$SZ; else echo over1mb_missing_marker_$SZ; exit 1; fi`,
    ],
    expect: { substrings: ["1mb"] },
  },
  {
    name: "CLI dead DNS — .invalid domain exits non-zero with coded DNS_LOOKUP_FAILED",
    feature: "edge-dns",
    url: "https://this-domain-does-not-exist-xyz.invalid/",
    tier: "auto",
    hardMs: 30_000,
    cmd: [
      "bash",
      "-c",
      `$BIN scrape https://this-domain-does-not-exist-xyz.invalid/ > /tmp/phv4-edge-dns.out 2>&1; RC=$?; [ $RC -ne 0 ] || exit 1; grep -q 'DNS_LOOKUP_FAILED' /tmp/phv4-edge-dns.out || exit 1; echo dns_coded_ok`,
    ],
    expect: { substrings: ["dns_coded_ok"] },
  },
];
