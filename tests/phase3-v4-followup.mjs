// SPDX-License-Identifier: MIT
// Phase 3 follow-up — oracle corrections for the three mispredicted parity rows (campaign v4).
// Run: PAGEHAUL_BIN=<packed> node tests/live-harness.mjs phase3 v4-followup tests/phase3-v4-followup.mjs
//
// The v4-parity run exposed three battery-oracle errors (the product behavior
// they hit is ledgered as findings 27-31, NOT fixed here — fixes are
// user-gated):
//
// 1. MCP watch: the original grep pattern '"hash"' can NEVER match — MCP
//    tool results are JSON.stringify'd into the JSON-RPC content text
//    (rpcResult in mcp.mjs), so every inner quote is backslash-escaped in the
//    output file bytes (\"hash\"). v3 got away with this because its
//    substrings were bare words ("Herman", "/about") — no quotes. Corrected
//    oracle: bare-word substrings only (changed + hash).
// 2. HTTP /crawl: the original row expected page CONTENT ("Golden Test
//    Page") — but crawl rows are links-only BY DESIGN at every entry point:
//    serve-handlers.mjs:499 strips html ("for XSS safety"), cli-handlers.mjs
//    562-563 strips it identically ("SEC: strip raw HTML from output"). The
//    row shape is {url, depth, links}. Corrected oracle pins that contract:
//    seed URL + links key present.
// 3. MCP crawl: same correction — the link graph arrives in the tool result
//    (ok:2:/about), not content.
//
// The crawl rows still take ~30-45s on the mock: the mock's follow-up pages
// are 115-byte valid HTML whose converted markdown scores 0 at the outcome
// gate, so auto-escalation walks the full chain (ultralight→light→balanced→
// heavy) for every small page — finding #30, plus the Chromium CFI/warm-pool
// crash chain (#31). The rows pin the endpoint contract, not the escalation
// behavior.
const MOCK = "http://127.0.0.1:18932";
const MOCKENV = { NODE_ENV: "", PAGEHAUL_SSRF_BYPASS: "1" };
const INIT =
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}';
const NOTE = '{"jsonrpc":"2.0","method":"notifications/initialized"}';

export const tests = [
  {
    name: "MCP watch mock — corrected oracle (bare-word substrings)",
    feature: "mcp-watch",
    url: `${MOCK}/static`,
    tier: "mcp",
    hardMs: 60_000,
    cmd: [
      "bash",
      "-c",
      `printf '%s\n' '${INIT}' '${NOTE}' '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"watch","arguments":{"url":"http://127.0.0.1:18932/static"}}}' | $BIN-mcp > /tmp/phv4-mcp-watch2.json 2>/dev/null; node tests/mcp-check.mjs /tmp/phv4-mcp-watch2.json ok:2:changed && node tests/mcp-check.mjs /tmp/phv4-mcp-watch2.json ok:2:hash`,
    ],
    env: MOCKENV,
    expect: { substrings: ["ok"] },
  },
  {
    // Links-only row shape is the deliberate contract (serve-handlers:499
    // strip). Oracle: seed URL + links key in the NDJSON row.
    name: "HTTP /crawl mock — link-graph contract (seed row + links)",
    feature: "http-crawl",
    url: `${MOCK}/static`,
    tier: "http",
    hardMs: 100_000,
    cmd: [
      "bash",
      "-c",
      `PAGEHAUL_RATE_MAX=1000 PAGEHAUL_PORT=18971 NODE_ENV='' PAGEHAUL_SSRF_BYPASS=1 $BIN serve >/dev/null 2>&1 & SVPID=$!; trap 'kill $SVPID 2>/dev/null' EXIT; for i in $(seq 1 20); do curl -s -m 2 http://127.0.0.1:18971/health >/dev/null 2>&1 && break; sleep 0.5; done; curl -s -m 90 "http://127.0.0.1:18971/crawl?url=http%3A%2F%2F127.0.0.1%3A18932%2Fstatic&maxPages=3&depth=1" > /tmp/phv4-crawl2.out; EC=$?; grep -q '"links"' /tmp/phv4-crawl2.out || exit 1; grep -q '/static' /tmp/phv4-crawl2.out || exit 1; echo crawl_contract_ok; exit $EC`,
    ],
    env: MOCKENV,
    expect: { substrings: ["crawl_contract_ok"] },
  },
  {
    name: "MCP crawl mock — link-graph contract (links + depth in result)",
    feature: "mcp-crawl",
    url: `${MOCK}/static`,
    tier: "mcp",
    hardMs: 100_000,
    cmd: [
      "bash",
      "-c",
      `printf '%s\n' '${INIT}' '${NOTE}' '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"crawl","arguments":{"url":"http://127.0.0.1:18932/static","maxPages":3,"maxDepth":1}}}' | $BIN-mcp > /tmp/phv4-mcp-crawl2.json 2>/dev/null; node tests/mcp-check.mjs /tmp/phv4-mcp-crawl2.json ok:2:/about && node tests/mcp-check.mjs /tmp/phv4-mcp-crawl2.json ok:2:depth`,
    ],
    env: MOCKENV,
    expect: { substrings: ["ok"] },
  },
];
