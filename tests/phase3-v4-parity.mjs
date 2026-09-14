// SPDX-License-Identifier: MIT
// Phase 3 — entry-point parity: HTTP API + MCP stdio via the packed binary (campaign v4).
// Run: PAGEHAUL_BIN=<packed> node tests/live-harness.mjs phase3 v4-parity tests/phase3-v4-parity.mjs
//
// Task-11 brief rulings (ledgered at analysis time):
// - EGRESS AT ENVELOPE EDGE (~500-515 of ~450-500 used) — mock-first: /crawl,
//   /extract, /map, /watch, bulk_scrape and the 429-oracle all run against the
//   mock fixture (port 18932) instead of live sites. Live egress total: 8
//   requests (6 HTTP /scrape tier=light + 2 MCP scrape). v3 used wikipedia for
//   crawl/extract — that parity point (endpoint wiring) is fully exercised by
//   the mock fixture; re-burning live egress on it buys nothing.
// - tier=light on every scrape path (brief's HTTP template): parity across
//   entry points. The auto-tier finding-15 FP is exhaustively documented in
//   phases 1-2 — this task does not re-prove it.
// - Unique ports per row (v3 pattern; the brief's single port 7721 risks
//   bind conflicts between sequential rows — the CDP orphan-listener lesson).
//   PAGEHAUL_RATE_MAX=1000 per brief: readiness probes + retries cannot trip.
// - /health IS rate-limited (serve-handlers.mjs:171) → the 429 row uses a
//   fixed sleep 2 boot wait (v3 pattern) instead of readiness probes: two
//   /health probes would consume the entire RATE_MAX=2 budget before the
//   three scrapes the row exists to measure.
// - sleep 1 between same-target sequential curls (watch row, 429 row):
//   SCRAPE_DOMAIN_MIN_MS=500 (serve-handlers.mjs:115) would 429 the second
//   same-domain request — that 429 is the DOMAIN limiter, not the IP-window
//   limiter the 429 row exists to prove.
// - MCP check substrings are single words (v3's unquoted `ok:2:Web scraping`
//   arg word-splits to "Web" — worked by luck; single words remove the trap).
const MOCK = "http://127.0.0.1:18932";
const MOCKENV = { NODE_ENV: "", PAGEHAUL_SSRF_BYPASS: "1" };
// v3 frame templates (tests/phase3-entry-points.mjs), verbatim.
const INIT =
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}';
const NOTE = '{"jsonrpc":"2.0","method":"notifications/initialized"}';

// Shared HTTP-row prelude: boot server (unique port, RATE_MAX=1000), trap
// teardown on every exit path (CDP lesson: guards that skip the kill orphan
// the listener), readiness via /health probe loop (10s cap), then the curl.
const boot = (port) =>
  `PAGEHAUL_RATE_MAX=1000 PAGEHAUL_PORT=${port} $BIN serve >/dev/null 2>&1 & SVPID=$!; trap 'kill $SVPID 2>/dev/null' EXIT; for i in $(seq 1 20); do curl -s -m 2 http://127.0.0.1:${port}/health >/dev/null 2>&1 && break; sleep 0.5; done; `;

export const tests = [
  // ---- HTTP /scrape ×6 (brief's 6 sites; tier=light, format=markdown) ----
  {
    name: "HTTP /scrape httpbin — markdown oracle",
    feature: "http-scrape",
    url: "https://httpbin.org/html",
    tier: "http",
    hardMs: 90_000,
    cmd: [
      "bash",
      "-c",
      boot(18960) +
        `curl -s -m 60 "http://127.0.0.1:18960/scrape?url=https%3A%2F%2Fhttpbin.org%2Fhtml&tier=light&format=markdown"`,
    ],
    expect: { substrings: ["Herman Melville"] },
  },
  {
    name: "HTTP /scrape wikipedia — markdown oracle (tier=light)",
    feature: "http-scrape",
    url: "https://en.wikipedia.org/wiki/Web_scraping",
    tier: "http",
    hardMs: 90_000,
    cmd: [
      "bash",
      "-c",
      boot(18961) +
        `curl -s -m 60 "http://127.0.0.1:18961/scrape?url=https%3A%2F%2Fen.wikipedia.org%2Fwiki%2FWeb_scraping&tier=light&format=markdown"`,
    ],
    expect: { substrings: ["Web scraping"] },
  },
  {
    name: "HTTP /scrape MDN — markdown oracle (tier=light)",
    feature: "http-scrape",
    url: "https://developer.mozilla.org/en-US/",
    tier: "http",
    hardMs: 90_000,
    cmd: [
      "bash",
      "-c",
      boot(18962) +
        `curl -s -m 60 "http://127.0.0.1:18962/scrape?url=https%3A%2F%2Fdeveloper.mozilla.org%2Fen-US%2F&tier=light&format=markdown"`,
    ],
    expect: { substrings: ["MDN"] },
  },
  {
    name: "HTTP /scrape HN — markdown oracle (tier=light)",
    feature: "http-scrape",
    url: "https://news.ycombinator.com",
    tier: "http",
    hardMs: 90_000,
    cmd: [
      "bash",
      "-c",
      boot(18963) +
        `curl -s -m 60 "http://127.0.0.1:18963/scrape?url=https%3A%2F%2Fnews.ycombinator.com&tier=light&format=markdown"`,
    ],
    expect: { substrings: ["Hacker News"] },
  },
  {
    name: "HTTP /scrape arxiv abs — markdown oracle (tier=light)",
    feature: "http-scrape",
    url: "https://arxiv.org/abs/1706.03762",
    tier: "http",
    hardMs: 90_000,
    cmd: [
      "bash",
      "-c",
      boot(18964) +
        `curl -s -m 60 "http://127.0.0.1:18964/scrape?url=https%3A%2F%2Farxiv.org%2Fabs%2F1706.03762&tier=light&format=markdown"`,
    ],
    expect: { substrings: ["Attention"] },
  },
  {
    name: "HTTP /scrape bbc /news — markdown oracle (tier=light)",
    feature: "http-scrape",
    url: "https://www.bbc.com/news",
    tier: "http",
    hardMs: 90_000,
    cmd: [
      "bash",
      "-c",
      boot(18965) +
        `curl -s -m 60 "http://127.0.0.1:18965/scrape?url=https%3A%2F%2Fwww.bbc.com%2Fnews&tier=light&format=markdown"`,
    ],
    expect: { substrings: ["BBC"] },
  },
  // ---- HTTP remaining endpoints (mock fixtures — zero live egress) ----
  {
    // v3 row shape + grep oracle: crawl response JSON contains page content
    // ("Golden Test Page" from the seed page) — stronger than v3's test -s.
    name: "HTTP /crawl mock depth=1 (pages returned)",
    feature: "http-crawl",
    url: `${MOCK}/static`,
    tier: "http",
    hardMs: 90_000,
    cmd: [
      "bash",
      "-c",
      `PAGEHAUL_RATE_MAX=1000 PAGEHAUL_PORT=18966 NODE_ENV='' PAGEHAUL_SSRF_BYPASS=1 $BIN serve >/dev/null 2>&1 & SVPID=$!; trap 'kill $SVPID 2>/dev/null' EXIT; for i in $(seq 1 20); do curl -s -m 2 http://127.0.0.1:18966/health >/dev/null 2>&1 && break; sleep 0.5; done; curl -s -m 60 "http://127.0.0.1:18966/crawl?url=http%3A%2F%2F127.0.0.1%3A18932%2Fstatic&maxPages=3&depth=1" > /tmp/phv4-crawl.out; EC=$?; grep -q 'Golden Test Page' /tmp/phv4-crawl.out || exit 1; echo crawl_ok; exit $EC`,
    ],
    env: MOCKENV,
    expect: { substrings: ["crawl_ok"] },
  },
  {
    // v3 oracle-fix shape (content.fields.title.value), mock fixture instead
    // of wikipedia (egress edge ruling): title=h1|text must yield the mock h1.
    name: "HTTP /extract mock — fields.title.value = golden h1",
    feature: "http-extract",
    url: `${MOCK}/static`,
    tier: "http",
    hardMs: 60_000,
    cmd: [
      "bash",
      "-c",
      `PAGEHAUL_RATE_MAX=1000 PAGEHAUL_PORT=18967 NODE_ENV='' PAGEHAUL_SSRF_BYPASS=1 $BIN serve >/dev/null 2>&1 & SVPID=$!; trap 'kill $SVPID 2>/dev/null' EXIT; for i in $(seq 1 20); do curl -s -m 2 http://127.0.0.1:18967/health >/dev/null 2>&1 && break; sleep 0.5; done; curl -s -m 60 "http://127.0.0.1:18967/extract?url=http%3A%2F%2F127.0.0.1%3A18932%2Fstatic&extract=title%3Dh1%7Ctext" > /tmp/phv4-extract.json; EC=$?; node -e "const d=JSON.parse(require('fs').readFileSync('/tmp/phv4-extract.json','utf8')); if(d.content?.fields?.title?.value!=='The Golden Test Page') process.exit(1)" || exit 1; echo extract_ok; exit $EC`,
    ],
    env: MOCKENV,
    expect: { substrings: ["extract_ok"] },
  },
  {
    // v3 row verbatim (mock sitemap, 3 URLs) — /about proves URLs parsed.
    name: "HTTP /map mock sitemap (3 URLs)",
    feature: "http-map",
    url: `${MOCK}/sitemap.xml`,
    tier: "http",
    hardMs: 60_000,
    cmd: [
      "bash",
      "-c",
      `PAGEHAUL_RATE_MAX=1000 PAGEHAUL_PORT=18968 NODE_ENV='' PAGEHAUL_SSRF_BYPASS=1 $BIN serve >/dev/null 2>&1 & SVPID=$!; trap 'kill $SVPID 2>/dev/null' EXIT; for i in $(seq 1 20); do curl -s -m 2 http://127.0.0.1:18968/health >/dev/null 2>&1 && break; sleep 0.5; done; curl -s -m 30 "http://127.0.0.1:18968/map?url=http%3A%2F%2F127.0.0.1%3A18932%2Fsitemap.xml"`,
    ],
    env: MOCKENV,
    expect: { substrings: ["/about"] },
  },
  {
    // HTTP /watch is SINGLE-SHOT (serve-handlers.mjs:525 — the CLAUDE.md
    // "also loops" note is stale; code wins). Two sequential calls: second
    // must report changed:false — the call-repeatedly loop contract.
    // sleep 1 between: SCRAPE_DOMAIN_MIN_MS=500 would 429 the second fetch.
    name: "HTTP /watch mock — 2nd call reports changed:false + hash",
    feature: "http-watch",
    url: `${MOCK}/static`,
    tier: "http",
    hardMs: 60_000,
    cmd: [
      "bash",
      "-c",
      `PAGEHAUL_RATE_MAX=1000 PAGEHAUL_PORT=18969 NODE_ENV='' PAGEHAUL_SSRF_BYPASS=1 $BIN serve >/dev/null 2>&1 & SVPID=$!; trap 'kill $SVPID 2>/dev/null' EXIT; for i in $(seq 1 20); do curl -s -m 2 http://127.0.0.1:18969/health >/dev/null 2>&1 && break; sleep 0.5; done; curl -s -m 30 "http://127.0.0.1:18969/watch?url=http%3A%2F%2F127.0.0.1%3A18932%2Fstatic" > /tmp/phv4-watch1.json; sleep 1; curl -s -m 30 "http://127.0.0.1:18969/watch?url=http%3A%2F%2F127.0.0.1%3A18932%2Fstatic" > /tmp/phv4-watch2.json; EC=$?; node -e "const d=JSON.parse(require('fs').readFileSync('/tmp/phv4-watch2.json','utf8')); if(d.ok!==true||d.changed!==false||!d.hash) process.exit(1)" || exit 1; echo watch_ok; exit $EC`,
    ],
    env: MOCKENV,
    expect: { substrings: ["watch_ok"] },
  },
  {
    // 429-oracle: RATE_MAX=2 (IP sliding window, serve-helpers.mjs:83-108).
    // Fixed sleep 2 boot wait — /health is ALSO rate-limited (:171), so a
    // readiness probe would burn the budget. sleep 1 between scrapes keeps
    // the DOMAIN limiter (500ms) out of the picture; the 3rd request must
    // 429 from the IP window. 429 from our own rate limiter = pass-correct.
    name: "HTTP rate limit: PAGEHAUL_RATE_MAX=2 → 3rd scrape 429",
    feature: "http-ratelimit",
    url: `${MOCK}/static`,
    tier: "http",
    hardMs: 60_000,
    cmd: [
      "bash",
      "-c",
      `PAGEHAUL_RATE_MAX=2 PAGEHAUL_PORT=18970 NODE_ENV='' PAGEHAUL_SSRF_BYPASS=1 $BIN serve >/dev/null 2>&1 & SVPID=$!; trap 'kill $SVPID 2>/dev/null' EXIT; sleep 2; C1=$(curl -s -m 30 -o /tmp/phv4-r1.out -w '%{http_code}' "http://127.0.0.1:18970/scrape?url=http%3A%2F%2F127.0.0.1%3A18932%2Fstatic&tier=ultralight"); sleep 1; C2=$(curl -s -m 30 -o /tmp/phv4-r2.out -w '%{http_code}' "http://127.0.0.1:18970/scrape?url=http%3A%2F%2F127.0.0.1%3A18932%2Fstatic&tier=ultralight"); sleep 1; C3=$(curl -s -m 30 -o /tmp/phv4-r3.out -w '%{http_code}' "http://127.0.0.1:18970/scrape?url=http%3A%2F%2F127.0.0.1%3A18932%2Fstatic&tier=ultralight"); test "$C1" = 200 && test "$C2" = 200 && test "$C3" = 429 && grep -q 'Golden Test Page' /tmp/phv4-r1.out && echo rate429_ok`,
    ],
    env: MOCKENV,
    expect: { substrings: ["rate429_ok"] },
  },
  // ---- MCP: handshake + tools/list (v3 verbatim) ----
  {
    name: "MCP initialize + tools/list returns all 6 tools",
    feature: "mcp-handshake",
    url: "stdio",
    tier: "mcp",
    cmd: [
      "bash",
      "-c",
      `printf '%s\n' '${INIT}' '${NOTE}' '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | $BIN-mcp > /tmp/phv4-mcp-list.json 2>/dev/null; node tests/mcp-check.mjs /tmp/phv4-mcp-list.json tools:2`,
    ],
    expect: {
      substrings: ["tools=bulk_scrape,crawl,extract,map,scrape,watch"],
    },
  },
  // ---- MCP tool calls ----
  {
    // v3 row verbatim — httpbin is the live MCP happy path.
    name: "MCP scrape httpbin — markdown content",
    feature: "mcp-scrape",
    url: "https://httpbin.org/html",
    tier: "mcp",
    hardMs: 90_000,
    cmd: [
      "bash",
      "-c",
      `printf '%s\n' '${INIT}' '${NOTE}' '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"scrape","arguments":{"url":"https://httpbin.org/html","format":"markdown"}}}' | $BIN-mcp > /tmp/phv4-mcp-scrape.json 2>/dev/null; node tests/mcp-check.mjs /tmp/phv4-mcp-scrape.json ok:2:Herman`,
    ],
    expect: { substrings: ["ok"] },
  },
  {
    // tier=light passed in args (parity with the HTTP rows; scrape tool schema
    // accepts tier). Avoids re-proving the exhaustively-documented auto FP.
    name: "MCP scrape wikipedia tier=light — markdown content",
    feature: "mcp-scrape",
    url: "https://en.wikipedia.org/wiki/Web_scraping",
    tier: "mcp",
    hardMs: 90_000,
    cmd: [
      "bash",
      "-c",
      `printf '%s\n' '${INIT}' '${NOTE}' '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"scrape","arguments":{"url":"https://en.wikipedia.org/wiki/Web_scraping","tier":"light","format":"markdown"}}}' | $BIN-mcp > /tmp/phv4-mcp-scrape-wiki.json 2>/dev/null; node tests/mcp-check.mjs /tmp/phv4-mcp-scrape-wiki.json ok:2:scraping`,
    ],
    expect: { substrings: ["ok"] },
  },
  {
    // v3 had no MCP crawl row. Mock seed, maxPages=3, maxDepth=1 (schema
    // defaults are 50 pages / depth 2 — far beyond what a row needs).
    name: "MCP crawl mock — pages with golden content",
    feature: "mcp-crawl",
    url: `${MOCK}/static`,
    tier: "mcp",
    hardMs: 90_000,
    cmd: [
      "bash",
      "-c",
      `printf '%s\n' '${INIT}' '${NOTE}' '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"crawl","arguments":{"url":"http://127.0.0.1:18932/static","maxPages":3,"maxDepth":1}}}' | $BIN-mcp > /tmp/phv4-mcp-crawl.json 2>/dev/null; node tests/mcp-check.mjs /tmp/phv4-mcp-crawl.json ok:2:Golden`,
    ],
    env: MOCKENV,
    expect: { substrings: ["ok"] },
  },
  {
    // v3 tested extract on wikipedia; mock exercises the same wiring at
    // zero egress. spec= (MCP param name — v3 oracle fix), h1 → golden title.
    name: "MCP extract mock — spec title=h1|text",
    feature: "mcp-extract",
    url: `${MOCK}/static`,
    tier: "mcp",
    hardMs: 60_000,
    cmd: [
      "bash",
      "-c",
      `printf '%s\n' '${INIT}' '${NOTE}' '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"extract","arguments":{"url":"http://127.0.0.1:18932/static","spec":"title=h1|text"}}}' | $BIN-mcp > /tmp/phv4-mcp-extract.json 2>/dev/null; node tests/mcp-check.mjs /tmp/phv4-mcp-extract.json ok:2:Golden`,
    ],
    env: MOCKENV,
    expect: { substrings: ["ok"] },
  },
  {
    // v3 row verbatim (mock sitemap fixture).
    name: "MCP map mock sitemap (3 URLs)",
    feature: "mcp-map",
    url: `${MOCK}/sitemap.xml`,
    tier: "mcp",
    hardMs: 60_000,
    cmd: [
      "bash",
      "-c",
      `printf '%s\n' '${INIT}' '${NOTE}' '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"map","arguments":{"url":"http://127.0.0.1:18932/sitemap.xml"}}}' | $BIN-mcp > /tmp/phv4-mcp-map.json 2>/dev/null; node tests/mcp-check.mjs /tmp/phv4-mcp-map.json ok:2:/about`,
    ],
    env: MOCKENV,
    expect: { substrings: ["ok"] },
  },
  {
    // MCP watch is single-shot (mcp.mjs schema text). One call; hash-key
    // presence grep + "changed" substring in the JSON-stringified result.
    name: "MCP watch mock — changed/hash reported",
    feature: "mcp-watch",
    url: `${MOCK}/static`,
    tier: "mcp",
    hardMs: 60_000,
    cmd: [
      "bash",
      "-c",
      `printf '%s\n' '${INIT}' '${NOTE}' '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"watch","arguments":{"url":"http://127.0.0.1:18932/static"}}}' | $BIN-mcp > /tmp/phv4-mcp-watch.json 2>/dev/null; grep -q '"hash"' /tmp/phv4-mcp-watch.json || exit 1; node tests/mcp-check.mjs /tmp/phv4-mcp-watch.json ok:2:changed`,
    ],
    env: MOCKENV,
    expect: { substrings: ["ok"] },
  },
  {
    // bulk_scrape: 3 mock URLs (sequential, throttled — hardMs covers it).
    // Result JSON carries per-URL content → golden h1 from /static.
    name: "MCP bulk_scrape 3 mock URLs — per-URL results",
    feature: "mcp-bulk",
    url: `${MOCK}/static`,
    tier: "mcp",
    hardMs: 120_000,
    cmd: [
      "bash",
      "-c",
      `printf '%s\n' '${INIT}' '${NOTE}' '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"bulk_scrape","arguments":{"urls":["http://127.0.0.1:18932/static","http://127.0.0.1:18932/about","http://127.0.0.1:18932/docs"],"tier":"light","format":"markdown"}}}' | $BIN-mcp > /tmp/phv4-mcp-bulk.json 2>/dev/null; node tests/mcp-check.mjs /tmp/phv4-mcp-bulk.json ok:2:Golden`,
    ],
    env: MOCKENV,
    expect: { substrings: ["ok"] },
  },
  // ---- MCP: JSON-RPC error paths + hostile inputs (v3 verbatim) ----
  {
    name: "MCP unknown method → -32601",
    feature: "mcp-errors",
    url: "stdio",
    tier: "mcp",
    cmd: [
      "bash",
      "-c",
      `printf '%s\n' '${INIT}' '${NOTE}' '{"jsonrpc":"2.0","id":2,"method":"no/such/method"}' | $BIN-mcp > /tmp/phv4-mcp-err.json 2>/dev/null; node tests/mcp-check.mjs /tmp/phv4-mcp-err.json errorcode:2:-32601`,
    ],
    expect: { substrings: ["ok"] },
  },
  {
    name: "MCP unknown tool name (__proto__) → tool error, no crash",
    feature: "mcp-errors",
    url: "stdio",
    tier: "mcp",
    cmd: [
      "bash",
      "-c",
      `printf '%s\n' '${INIT}' '${NOTE}' '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"__proto__","arguments":{"url":"https://httpbin.org/html"}}}' | $BIN-mcp > /tmp/phv4-mcp-toolerr.json 2>/dev/null; node tests/mcp-check.mjs /tmp/phv4-mcp-toolerr.json toolerr:2`,
    ],
    expect: { substrings: ["ok"] },
  },
  {
    name: "MCP hostile JSON-RPC (array + string + null + object-id) → valid errors, no crash",
    feature: "mcp-errors",
    url: "stdio",
    tier: "mcp",
    cmd: [
      "bash",
      "-c",
      `printf '%s\n' '[1,2,3]' '"just a string"' 'null' '{"jsonrpc":"2.0"}' '{"jsonrpc":"2.0","id":{"evil":"object"},"method":"tools/list"}' | $BIN-mcp > /tmp/phv4-mcp-hostile.json 2>/dev/null; node tests/mcp-check.mjs /tmp/phv4-mcp-hostile.json hostile`,
    ],
    expect: { substrings: ["ok"] },
  },
  {
    name: "MCP scrape SSRF URL (169.254.169.254 metadata) → blocked",
    feature: "mcp-sec",
    url: "http://169.254.169.254/latest/meta-data",
    tier: "mcp",
    cmd: [
      "bash",
      "-c",
      `printf '%s\n' '${INIT}' '${NOTE}' '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"scrape","arguments":{"url":"http://169.254.169.254/latest/meta-data"}}}' | $BIN-mcp > /tmp/phv4-mcp-ssrf.json 2>/dev/null; node tests/mcp-check.mjs /tmp/phv4-mcp-ssrf.json ssrf:2`,
    ],
    expect: { substrings: ["ok"] },
  },
];
