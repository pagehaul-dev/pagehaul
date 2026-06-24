#!/usr/bin/env node
/**
 * pagehaul MCP server — Model Context Protocol tool over stdio.
 *
 * Exposes a single `scrape` tool for LLM agents (Claude, GPT, etc.)
 * via JSON-RPC 2.0 over stdin/stdout (MCP stdio transport).
 *
 * Usage:
 *   node lib/mcp.mjs
 *   npm run mcp
 *
 * MCP config (add to your MCP client config):
 *   { "command": "node", "args": ["src/lib/mcp.mjs"] }
 */

import { scrapeUrl, VERSION } from '../serve.mjs';

const TOOLS = [
  {
    name: 'scrape',
    description:
      'Scrape a URL and return its content as Markdown, HTML, or JSON. Handles anti-bot detection, JavaScript rendering, and content extraction automatically.',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          format: 'uri',
          description: 'URL to scrape (http:// or https://)',
        },
        tier: {
          type: 'string',
          enum: ['auto', 'ultralight', 'light', 'balanced', 'heavy'],
          description:
            'Scraping tier. "auto" (default) tries lightweight methods first and escalates. "ultralight" uses got-scraping with anti-detection. "light" uses native fetch. "balanced" and "heavy" use a headless browser.',
        },
        format: {
          type: 'string',
          enum: ['markdown', 'html', 'json'],
          description:
            'Output format. "markdown" (default) returns clean Markdown. "html" returns sanitized HTML. "json" returns structured data with title, text, links, and metadata.',
        },
        selector: {
          type: 'string',
          description:
            'CSS selector to scope extraction to a specific element (e.g., "article", ".main-content").',
        },
      },
      required: ['url'],
    },
  },
];

// ─── JSON-RPC 2.0 helpers ─────────────────────────────────────────────────────

function rpcResult(id, result) {
  return JSON.stringify({ jsonrpc: '2.0', id, result });
}

function rpcError(id, code, message) {
  return JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } });
}

// ─── Request handler ──────────────────────────────────────────────────────────

async function handleRequest(msg) {
  const { method, params, id } = msg;

  // why: MCP initialize handshake — required before any tool calls
  if (method === 'initialize') {
    return rpcResult(id, {
      protocolVersion: '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: 'pagehaul', version: VERSION },
    });
  }

  // why: notification — no response needed (no id)
  if (method === 'notifications/initialized') return null;

  // why: tool discovery — client calls this to list available tools
  if (method === 'tools/list') {
    return rpcResult(id, { tools: TOOLS });
  }

  // why: tool execution — the core entry point
  if (method === 'tools/call') {
    const { name, arguments: args } = params || {};
    if (name !== 'scrape') {
      return rpcError(id, -32602, `Unknown tool: ${name}`);
    }
    if (!args?.url) {
      return rpcResult(id, {
        content: [{ type: 'text', text: 'Error: url parameter is required' }],
        isError: true,
      });
    }
    try {
      const { content, tier } = await scrapeUrl(
        args.url,
        args.tier || 'auto',
        args.format || 'markdown',
        { selector: args.selector },
      );
      return rpcResult(id, {
        content: [{ type: 'text', text: content }],
        // why: metadata helps the agent decide if it needs to retry with a different tier
        _meta: { tier, format: args.format || 'markdown' },
      });
    } catch (err) {
      return rpcResult(id, {
        content: [{ type: 'text', text: `Error scraping ${args.url}: ${err.message}` }],
        isError: true,
      });
    }
  }

  return rpcError(id, -32601, `Method not found: ${method}`);
}

export { handleRequest, TOOLS };

// ─── Stdio transport ──────────────────────────────────────────────────────────
// why: MCP stdio transport reads newline-delimited JSON-RPC from stdin,
// writes responses to stdout. No HTTP server needed.

let _buffer = '';

process.stdin.setEncoding('utf8');
process.stdin.on('data', async (chunk) => {
  _buffer += chunk;
  // why: MCP messages are newline-delimited — process one at a time
  const lines = _buffer.split('\n');
  _buffer = lines.pop(); // keep incomplete line in buffer

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      continue;
    }

    // why: notifications have no id — don't send a response
    const response = await handleRequest(msg);
    if (response !== null) {
      process.stdout.write(response + '\n');
    }
  }
});

process.stdin.on('end', () => process.exit(0));
