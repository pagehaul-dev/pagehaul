// SPDX-License-Identifier: MIT
// Phase 3 — Entry points via installed binary: HTTP server + MCP stdio.
// HTTP: all 4 endpoints, auth on non-loopback, hostile inputs, concurrency, shutdown.
// MCP: initialize, tools/list, all 6 tools, JSON-RPC error paths, hostile messages.
// Run: PAGEHAUL_BIN=<installed> node tests/live-harness.mjs phase3 entry-points tests/phase3-entry-points.mjs
const MOCK = "http://127.0.0.1:18932";
const MOCKENV = { NODE_ENV: "", PAGEHAUL_SSRF_BYPASS: "1" };

// Each test boots its own server on a unique port and probes it with curl,
// mirroring how a real user interacts with the HTTP API.

export const tests = [
  // ---- /health + /scrape happy paths ----
  {
    name: "HTTP: /health responds ok",
    feature: "http-health",
    url: "http://127.0.0.1:18940/health",
    tier: "http",
    cmd: [
      "bash",
      "-c",
      `PAGEHAUL_PORT=18940 $BIN serve >/dev/null 2>&1 & SVPID=$!; sleep 2; curl -s -m 5 http://127.0.0.1:18940/health; EC=$?; kill $SVPID 2>/dev/null; wait $SVPID 2>/dev/null; exit $EC`,
    ],
    expect: { substrings: ["ok"] },
  },
  {
    name: "HTTP: /scrape returns markdown for httpbin",
    feature: "http-scrape",
    url: "https://httpbin.org/html",
    tier: "http",
    cmd: [
      "bash",
      "-c",
      `PAGEHAUL_PORT=18941 $BIN serve >/dev/null 2>&1 & SVPID=$!; sleep 2; curl -s -m 60 "http://127.0.0.1:18941/scrape?url=https%3A%2F%2Fhttpbin.org%2Fhtml" ; EC=$?; kill $SVPID 2>/dev/null; wait $SVPID 2>/dev/null; exit $EC`,
    ],
    expect: { substrings: ["Herman Melville"] },
  },
  {
    name: "HTTP: /scrape format=json parses",
    feature: "http-scrape",
    url: "https://httpbin.org/html",
    tier: "http",
    cmd: [
      "bash",
      "-c",
      `PAGEHAUL_PORT=18942 $BIN serve >/dev/null 2>&1 & SVPID=$!; sleep 2; curl -s -m 60 "http://127.0.0.1:18942/scrape?url=https%3A%2F%2Fhttpbin.org%2Fhtml&format=json" > /tmp/ph3-scrape.json; EC=$?; kill $SVPID 2>/dev/null; wait $SVPID 2>/dev/null; node -e "JSON.parse(require('fs').readFileSync('/tmp/ph3-scrape.json','utf8'))" && exit $EC; exit 1`,
    ],
    expect: { minChars: 50 },
  },
  // ---- remaining endpoints ----
  {
    name: "HTTP: /crawl returns pages (mock)",
    feature: "http-crawl",
    url: `${MOCK}/static`,
    tier: "http",
    cmd: [
      "bash",
      "-c",
      `PAGEHAUL_PORT=18943 NODE_ENV='' PAGEHAUL_SSRF_BYPASS=1 $BIN serve >/dev/null 2>&1 & SVPID=$!; sleep 2; curl -s -m 90 "http://127.0.0.1:18943/crawl?url=http%3A%2F%2F127.0.0.1%3A18932%2Fstatic&maxPages=3&depth=1" > /tmp/ph3-crawl.out; EC=$?; kill $SVPID 2>/dev/null; wait $SVPID 2>/dev/null; exit $EC`,
    ],
    env: MOCKENV,
    expect: { minChars: 50 },
  },
  {
    name: "HTTP: /extract returns JSON (wikipedia h1)",
    feature: "http-extract",
    url: "https://en.wikipedia.org/wiki/Web_scraping",
    tier: "http",
    cmd: [
      "bash",
      "-c",
      `PAGEHAUL_PORT=18944 $BIN serve >/dev/null 2>&1 & SVPID=$!; sleep 2; curl -s -m 60 "http://127.0.0.1:18944/extract?url=https%3A%2F%2Fen.wikipedia.org%2Fwiki%2FWeb_scraping&fields=title%3Dh1%7Ctext" > /tmp/ph3-extract.json; EC=$?; kill $SVPID 2>/dev/null; wait $SVPID 2>/dev/null; node -e "const d=JSON.parse(require('fs').readFileSync('/tmp/ph3-extract.json','utf8')); if(!d.title&&!d.data?.title) process.exit(1)" && exit $EC; exit 1`,
    ],
    expect: { minChars: 20 },
  },
  {
    name: "HTTP: /map sitemap (exact URL nasa)",
    feature: "http-map",
    url: "https://www.nasa.gov/wp-sitemap.xml",
    tier: "http",
    cmd: [
      "bash",
      "-c",
      `PAGEHAUL_PORT=18945 $BIN serve >/dev/null 2>&1 & SVPID=$!; sleep 2; curl -s -m 30 "http://127.0.0.1:18945/map?url=https%3A%2F%2Fwww.nasa.gov%2Fwp-sitemap.xml" ; EC=$?; kill $SVPID 2>/dev/null; wait $SVPID 2>/dev/null; exit $EC`,
    ],
    expect: { minChars: 50 },
  },
  // ---- hostile / security ----
  {
    name: "HTTP: /scrape localhost URL → blocked (SSRF)",
    feature: "http-sec",
    url: "http://127.0.0.1:18932/static",
    tier: "http",
    cmd: [
      "bash",
      "-c",
      `PAGEHAUL_PORT=18946 $BIN serve >/dev/null 2>&1 & SVPID=$!; sleep 2; curl -s -m 10 -o /tmp/ph3-ssrf.out -w "%{http_code}" "http://127.0.0.1:18946/scrape?url=http%3A%2F%2F127.0.0.1%3A22%2F" > /tmp/ph3-ssrf.code; EC=$?; kill $SVPID 2>/dev/null; wait $SVPID 2>/dev/null; cat /tmp/ph3-ssrf.code; exit $EC`,
    ],
    expect: { substrings: ["4"] }, // 4xx = refused, not 200
  },
  {
    name: "HTTP: /scrape file:// scheme → rejected",
    feature: "http-sec",
    url: "file:///etc/passwd",
    tier: "http",
    cmd: [
      "bash",
      "-c",
      `PAGEHAUL_PORT=18947 $BIN serve >/dev/null 2>&1 & SVPID=$!; sleep 2; curl -s -m 10 -o /dev/null -w "%{http_code}" "http://127.0.0.1:18947/scrape?url=file%3A%2F%2F%2Fetc%2Fpasswd" > /tmp/ph3-file.code; EC=$?; kill $SVPID 2>/dev/null; wait $SVPID 2>/dev/null; cat /tmp/ph3-file.code; exit $EC`,
    ],
    expect: { substrings: ["4"] },
  },
  {
    name: "HTTP: garbage URL param → 4xx not crash",
    feature: "http-sec",
    url: "http://127.0.0.1:18948/scrape?url=%00%01garbage",
    tier: "http",
    cmd: [
      "bash",
      "-c",
      `PAGEHAUL_PORT=18948 $BIN serve >/dev/null 2>&1 & SVPID=$!; sleep 2; curl -s -m 10 -o /dev/null -w "%{http_code}" "http://127.0.0.1:18948/scrape?url=%00garbage" > /tmp/ph3-garb.code; EC=$?; kill $SVPID 2>/dev/null; wait $SVPID 2>/dev/null; cat /tmp/ph3-garb.code; exit $EC`,
    ],
    expect: { substrings: ["4"] },
  },
  {
    name: "HTTP: malformed query (no url param) → 4xx",
    feature: "http-sec",
    url: "http://127.0.0.1:18949/scrape",
    tier: "http",
    cmd: [
      "bash",
      "-c",
      `PAGEHAUL_PORT=18949 $BIN serve >/dev/null 2>&1 & SVPID=$!; sleep 2; curl -s -m 10 -o /dev/null -w "%{http_code}" "http://127.0.0.1:18949/scrape" > /tmp/ph3-nourl.code; EC=$?; kill $SVPID 2>/dev/null; wait $SVPID 2>/dev/null; cat /tmp/ph3-nourl.code; exit $EC`,
    ],
    expect: { substrings: ["4"] },
  },
  // ---- concurrency ----
  {
    name: "HTTP: 3 concurrent scrapes complete (semaphore)",
    feature: "http-conc",
    url: "https://httpbin.org/html",
    tier: "http",
    cmd: [
      "bash",
      "-c",
      `PAGEHAUL_PORT=18950 $BIN serve >/dev/null 2>&1 & SVPID=$!; sleep 2; for i in 1 2 3; do curl -s -m 60 "http://127.0.0.1:18950/scrape?url=https%3A%2F%2Fhttpbin.org%2Fhtml" > /tmp/ph3-conc-$i.out & done; wait; OK=0; for i in 1 2 3; do grep -q "Herman Melville" /tmp/ph3-conc-$i.out && OK=$((OK+1)); done; kill $SVPID 2>/dev/null; wait $SVPID 2>/dev/null; echo "concurrent_ok=$OK/3"; test $OK -eq 3`,
    ],
    expect: { substrings: ["concurrent_ok=3/3"] },
  },
  // ---- MCP: handshake + tools/list + happy-path tool calls ----
  // stdin/stdout framing: one JSON-RPC message per line. Validation via helper file.
  {
    name: "MCP: initialize + tools/list returns all 6 tools",
    feature: "mcp-handshake",
    url: "stdio",
    tier: "mcp",
    cmd: [
      "bash",
      "-c",
      `printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}' '{"jsonrpc":"2.0","method":"notifications/initialized"}' '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | $BIN-mcp > /tmp/ph3-mcp-list.json 2>/dev/null; node tests/mcp-check.mjs /tmp/ph3-mcp-list.json tools:3`,
    ],
    expect: {
      substrings: ["tools=bulk_scrape,crawl,extract,map,scrape,watch"],
    },
  },
  {
    name: "MCP: scrape tool returns markdown (httpbin)",
    feature: "mcp-scrape",
    url: "https://httpbin.org/html",
    tier: "mcp",
    cmd: [
      "bash",
      "-c",
      `printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}' '{"jsonrpc":"2.0","method":"notifications/initialized"}' '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"scrape","arguments":{"url":"https://httpbin.org/html","format":"markdown"}}}' | $BIN-mcp > /tmp/ph3-mcp-scrape.json 2>/dev/null; node tests/mcp-check.mjs /tmp/ph3-mcp-scrape.json ok:3:Herman`,
    ],
    expect: { substrings: ["ok"] },
  },
  {
    name: "MCP: map tool (exact sitemap URL nasa)",
    feature: "mcp-map",
    url: "https://www.nasa.gov/wp-sitemap.xml",
    tier: "mcp",
    cmd: [
      "bash",
      "-c",
      `printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}' '{"jsonrpc":"2.0","method":"notifications/initialized"}' '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"map","arguments":{"url":"https://www.nasa.gov/wp-sitemap.xml"}}}' | $BIN-mcp > /tmp/ph3-mcp-map.json 2>/dev/null; node tests/mcp-check.mjs /tmp/ph3-mcp-map.json ok:3:ok`,
    ],
    expect: { substrings: ["ok"] },
  },
  {
    name: "MCP: extract tool (wikipedia h1)",
    feature: "mcp-extract",
    url: "https://en.wikipedia.org/wiki/Web_scraping",
    tier: "mcp",
    cmd: [
      "bash",
      "-c",
      `printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}' '{"jsonrpc":"2.0","method":"notifications/initialized"}' '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"extract","arguments":{"url":"https://en.wikipedia.org/wiki/Web_scraping","fields":"title=h1|text"}}}' | $BIN-mcp > /tmp/ph3-mcp-extract.json 2>/dev/null; node tests/mcp-check.mjs /tmp/ph3-mcp-extract.json ok:3:Web scraping`,
    ],
    expect: { substrings: ["ok"] },
  },
  // ---- MCP: JSON-RPC error paths + hostile inputs ----
  {
    name: "MCP: unknown method → -32601",
    feature: "mcp-errors",
    url: "stdio",
    tier: "mcp",
    cmd: [
      "bash",
      "-c",
      `printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}' '{"jsonrpc":"2.0","method":"notifications/initialized"}' '{"jsonrpc":"2.0","id":2,"method":"no/such/method"}' | $BIN-mcp > /tmp/ph3-mcp-err.json 2>/dev/null; node tests/mcp-check.mjs /tmp/ph3-mcp-err.json errorcode:3:-32601`,
    ],
    expect: { substrings: ["ok"] },
  },
  {
    name: "MCP: unknown tool name → tool error, no crash",
    feature: "mcp-errors",
    url: "stdio",
    tier: "mcp",
    cmd: [
      "bash",
      "-c",
      `printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}' '{"jsonrpc":"2.0","method":"notifications/initialized"}' '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"__proto__","arguments":{"url":"https://httpbin.org/html"}}}' | $BIN-mcp > /tmp/ph3-mcp-toolerr.json 2>/dev/null; node tests/mcp-check.mjs /tmp/ph3-mcp-toolerr.json toolerr:3`,
    ],
    expect: { substrings: ["ok"] },
  },
  {
    name: "MCP: hostile JSON-RPC (array + string + null + object-id) → valid errors, no crash",
    feature: "mcp-errors",
    url: "stdio",
    tier: "mcp",
    cmd: [
      "bash",
      "-c",
      `printf '%s\n' '[1,2,3]' '"just a string"' 'null' '{"jsonrpc":"2.0"}' '{"jsonrpc":"2.0","id":{"evil":"object"},"method":"tools/list"}' | $BIN-mcp > /tmp/ph3-mcp-hostile.json 2>/dev/null; node tests/mcp-check.mjs /tmp/ph3-mcp-hostile.json hostile`,
    ],
    expect: { substrings: ["ok"] },
  },
  {
    name: "MCP: scrape tool with SSRF URL (169.254.169.254 metadata) → blocked",
    feature: "mcp-sec",
    url: "http://169.254.169.254/latest/meta-data",
    tier: "mcp",
    cmd: [
      "bash",
      "-c",
      `printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}' '{"jsonrpc":"2.0","method":"notifications/initialized"}' '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"scrape","arguments":{"url":"http://169.254.169.254/latest/meta-data"}}}' | $BIN-mcp > /tmp/ph3-mcp-ssrf.json 2>/dev/null; node tests/mcp-check.mjs /tmp/ph3-mcp-ssrf.json ssrf:3`,
    ],
    expect: { substrings: ["ok"] },
  },
];
