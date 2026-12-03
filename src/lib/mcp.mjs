#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * pagehaul MCP server — Model Context Protocol tools over stdio.
 *
 * Exposes 6 tools (scrape, crawl, extract, map, watch, bulk_scrape) for LLM agents
 * via JSON-RPC 2.0 over stdin/stdout (MCP stdio transport).
 *
 * Usage:
 *   node lib/mcp.mjs
 *   npm run mcp
 *
 * MCP config (add to your MCP client config):
 *   { "command": "node", "args": ["src/lib/mcp.mjs"] }
 *
 * This file is the barrel + entry point only. Protocol layer: mcp-protocol.mjs.
 * Tool registry: mcp-tools.mjs. Stdio transport: mcp-stream.mjs. None of them
 * import this barrel — the graph stays acyclic:
 *   barrel ← stream ← protocol ← tools ← leaves
 */

import dns from 'node:dns';
// IPv4-first DNS: undici (native fetch) breaks on dual-stack hosts without IPv6.
dns.setDefaultResultOrder('ipv4first');

import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';
import { startStdioTransport } from './mcp-stream.mjs';

export {
  handleRequest,
  _withTimeout,
  _frameContent,
  _truncateJsonFields,
  _structuralTruncateJson,
  getMcpMetricsSnapshot,
} from './mcp-protocol.mjs';

export { TOOLS, TOOL_HANDLERS } from './mcp-tools.mjs';

// Guard: only attach listeners when run as main entry point — prevents event
// loop hang when imported by tests or other modules. realpathSync handles npm
// bin symlinks (argv[1] may differ from import.meta.url).
const _selfPath = fileURLToPath(import.meta.url);
if (
  process.argv[1] &&
  (process.argv[1] === _selfPath ||
    (() => {
      try {
        return realpathSync(process.argv[1]) === _selfPath;
      } catch {
        return false;
      }
    })())
) {
  startStdioTransport();
}
