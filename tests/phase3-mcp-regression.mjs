// SPDX-License-Identifier: MIT
// Hostile MCP regression — re-runs the 4 security/MCP tests against the installed bin.
// Derived from phase3-entry-points.mjs; dedicated batch because live-harness has no filter.
// why named `tests` export: live-harness.mjs:313 imports `.tests` — a default
// export makes `tests is not iterable`. $BIN substitution: the harness
// replaces inline `$BIN` strings in cmd elements; `$BIN-mcp` resolves the
// companion MCP bin. The relative mcp-check path keeps the check runnable
// from the repo root the harness spawns from.

export const tests = [
  {
    name: "MCP: unknown method → -32601",
    feature: "mcp-errors",
    url: "stdio",
    tier: "mcp",
    cmd: [
      "bash",
      "-c",
      `printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}' '{"jsonrpc":"2.0","method":"notifications/initialized"}' '{"jsonrpc":"2.0","id":2,"method":"no/such/method"}' | $BIN-mcp > /tmp/ph3reg-mcp-err.json 2>/dev/null; node tests/mcp-check.mjs /tmp/ph3reg-mcp-err.json errorcode:2:-32601`,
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
      `printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}' '{"jsonrpc":"2.0","method":"notifications/initialized"}' '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"__proto__","arguments":{"url":"https://httpbin.org/html"}}}' | $BIN-mcp > /tmp/ph3reg-mcp-toolerr.json 2>/dev/null; node tests/mcp-check.mjs /tmp/ph3reg-mcp-toolerr.json toolerr:2`,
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
      `printf '%s\n' '[1,2,3]' '"just a string"' 'null' '{"jsonrpc":"2.0"}' '{"jsonrpc":"2.0","id":{"evil":"object"},"method":"tools/list"}' | $BIN-mcp > /tmp/ph3reg-mcp-hostile.json 2>/dev/null; node tests/mcp-check.mjs /tmp/ph3reg-mcp-hostile.json hostile`,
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
      `printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}' '{"jsonrpc":"2.0","method":"notifications/initialized"}' '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"scrape","arguments":{"url":"http://169.254.169.254/latest/meta-data"}}}' | $BIN-mcp > /tmp/ph3reg-mcp-ssrf.json 2>/dev/null; node tests/mcp-check.mjs /tmp/ph3reg-mcp-ssrf.json ssrf:2`,
    ],
    expect: { substrings: ["ok"] },
  },
];
