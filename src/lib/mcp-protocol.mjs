// SPDX-License-Identifier: MIT
/**
 * pagehaul MCP JSON-RPC protocol layer.
 *
 * Request dispatch (handleRequest), the 120s per-call timeout (_withTimeout),
 * result framing (_frameContent) and JSON truncation (_truncateJsonFields,
 * _structuralTruncateJson), and the per-tool latency snapshot
 * (getMcpMetricsSnapshot).
 *
 * Imports TOOLS/TOOL_HANDLERS/rpcResult/rpcError from mcp-tools.mjs and leaf
 * modules only. Never imports the barrel (mcp.mjs) — keeps the graph acyclic:
 *   barrel ← stream ← protocol ← tools ← leaves
 */

import { TraceContext, createTelemetryLogger } from './observability.mjs';
import { PagehaulError, SCRAPE_TIMEOUT } from './errors.mjs';
import { VERSION } from './version.mjs';
import { sanitizeForLog } from './logger.mjs';
import { redactUrlsInText } from './ssrf.mjs';
import {
  TOOLS,
  TOOL_HANDLERS,
  rpcResult,
  rpcError,
  _frameContent,
  _truncateJsonFields,
  _structuralTruncateJson,
} from './mcp-tools.mjs';

// Cache hint on the tools/list result. The tool registry is static and
// identical for every user, so it is public; ttlMs is a CLIENT-side freshness
// hint for the registry — NOT the HTML cache TTL.
const _STATIC_RESULT_TTL_MS = 300_000; // why: 5 min — the spec's own tools/list example value

// MCP observability: structured JSONL logger to stderr (stdout is JSON-RPC)
const _mcpLogger = createTelemetryLogger({ module: 'mcp', output: 'stderr' });

// Per-tool latency tracking (in-memory, exposed via getMcpMetricsSnapshot)
const _toolLatencies = new Map(); // toolName -> number[] (ms)
function _recordToolLatency(toolName, ms, _outcome) {
  if (!_toolLatencies.has(toolName)) _toolLatencies.set(toolName, []);
  _toolLatencies.get(toolName).push(ms);
  // Keep bounded (last 1000 per tool)
  const arr = _toolLatencies.get(toolName);
  if (arr.length > 1000) arr.splice(0, arr.length - 1000);
}

// Exported for observability coverage tests / metrics
export function getMcpMetricsSnapshot() {
  const out = {};
  for (const [name, arr] of _toolLatencies.entries()) {
    const sorted = [...arr].sort((a, b) => a - b);
    out[name] = {
      count: sorted.length,
      p50: sorted.length ? sorted[Math.ceil(0.5 * sorted.length) - 1] : 0,
      p95: sorted.length ? sorted[Math.ceil(0.95 * sorted.length) - 1] : 0,
      p99: sorted.length ? sorted[Math.ceil(0.99 * sorted.length) - 1] : 0,
    };
  }
  return out;
}

// ─── Request handler ──────────────────────────────────────────────────────────

async function handleRequest(msg) {
  // Guard against null, non-object, or array messages -> JSON-RPC -32600 (never a TypeError).
  if (msg === null || typeof msg !== 'object' || Array.isArray(msg)) {
    return rpcError(null, -32600, 'Invalid request');
  }
  const { method, params, id } = msg;
  if (typeof method !== 'string') {
    return rpcError(id, -32600, 'Invalid request');
  }

  // why: MCP initialize handshake — required before any tool calls
  if (method === 'initialize') {
    return rpcResult(id, {
      protocolVersion: '2026-07-28',
      capabilities: { tools: {} },
      serverInfo: { name: 'pagehaul', version: VERSION },
    });
  }

  // why: JSON-RPC 2.0 §4.1 — the Server MUST NOT reply to a Notification.
  // Generalized to all notifications/*, not just notifications/initialized.
  if (method.startsWith('notifications/')) return null;

  // why: tool discovery — client calls this to list available tools
  if (method === 'tools/list') {
    return rpcResult(id, { tools: TOOLS, ttlMs: _STATIC_RESULT_TTL_MS, cacheScope: 'public' });
  }

  // why: server/discover is a JSON-RPC METHOD (sibling of tools/list), not a tool.
  // DiscoverResult per spec 2026-07-28: supportedVersions is an ARRAY; capabilities uses
  // the standard capability names; serverInfo lives in the reserved _meta namespace.
  if (method === 'server/discover') {
    return rpcResult(id, {
      supportedVersions: ['2026-07-28'],
      capabilities: { tools: {} },
      _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'pagehaul', version: VERSION } },
      ttlMs: _STATIC_RESULT_TTL_MS,
      cacheScope: 'public',
    });
  }

  // why: ping is a JSON-RPC REQUEST (has an id) — must answer rpcResult(id, {}).
  // A ping notification (no id) gets no response per §4.1 → null.
  if (method === 'ping') return id === undefined ? null : rpcResult(id, {});

  // why: tool execution — the core entry point
  if (method === 'tools/call') {
    const { name, arguments: args } = params || {};
    // Guard: name must be a string before Object.hasOwn (Object.create(null) must not throw).
    if (typeof name !== 'string') {
      return rpcError(id, -32602, 'Invalid tool name');
    }
    // SEC-AUDIT (FUZZ-3/MCP-1): Object.hasOwn prevents __proto__/constructor/toString
    // from resolving to inherited Object.prototype methods (which are truthy but not handlers)
    const handler = Object.hasOwn(TOOL_HANDLERS, name) ? TOOL_HANDLERS[name] : undefined;
    if (!handler) {
      _mcpLogger.warn('unknown-tool', { tool: name, traceId: null });
      return rpcError(id, -32602, 'Unknown tool');
    }
    if (!args || typeof args !== 'object' || Array.isArray(args)) {
      _mcpLogger.warn('invalid-args', { tool: name, traceId: null });
      return rpcError(id, -32602, `Invalid arguments for ${name}`);
    }

    // MCP observability: trace context from params._meta (W3C traceparent) or generate
    const meta = (params && params._meta) || (msg && msg._meta) || {};
    let traceId;
    let spanId;
    const extracted = TraceContext.extract(meta);
    if (extracted) {
      traceId = extracted.traceId;
      spanId = extracted.spanId;
    } else if (typeof meta.traceId === 'string' && /^[0-9a-f]{32}$/i.test(meta.traceId)) {
      // Validate traceId/spanId type, hex format, and length before storing.
      traceId = meta.traceId;
      spanId =
        typeof meta.spanId === 'string' && /^[0-9a-f]{16}$/i.test(meta.spanId)
          ? meta.spanId
          : TraceContext.generateSpanId();
    } else {
      traceId = TraceContext.generateTraceId();
      spanId = TraceContext.generateSpanId();
    }

    // Per-call logger with trace context so top-level traceId matches
    const callLogger = createTelemetryLogger({ module: 'mcp', traceId, spanId, output: 'stderr' });

    const start = Date.now();
    let outcome = 'ok';
    try {
      const result = await _withTimeout(handler, args, id);
      return result;
    } catch (err) {
      outcome = 'error';
      // Truncate redacted message to limit exposure of any residual sensitive content
      // (council-reviewed convention: sanitizeForLog + redactUrlsInText; +200-char cap here)
      const _errMsg = sanitizeForLog(redactUrlsInText(err?.message || ''));
      callLogger.error('tool-error', {
        tool: name,
        error: _errMsg.length > 200 ? _errMsg.slice(0, 200) + '…[TRUNCATED]' : _errMsg,
      });
      throw err;
    } finally {
      const ms = Date.now() - start;
      _recordToolLatency(name, ms, outcome);
      callLogger.info('tool-complete', { tool: name, latencyMs: ms, outcome });
    }
  }

  return rpcError(id, -32601, 'Method not found');
}

// ─── TIMEOUT WRAPPER ──────────────────────────────────────────────────────────
// why: MCP tool calls run in stdio transport — a stuck handler blocks ALL subsequent
// requests (readline is sequential). 120s matches the browser tier's default timeout.
// Uses AbortController to cancel underlying operations on timeout, preventing
// floating promises that consume browser/network resources after client timeout.
const _withTimeout = (handler, args, id, ms = 120000) => {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new PagehaulError(SCRAPE_TIMEOUT, `Tool timed out after ${ms / 1000}s`));
    }, ms);
  });
  let promise;
  try {
    // Wrap handler invocation so a synchronous throw still clears the timer.
    promise = handler({ ...args, signal: controller.signal }, id);
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

export {
  handleRequest,
  _withTimeout,
  _frameContent,
  _truncateJsonFields,
  _structuralTruncateJson,
  rpcResult,
  rpcError,
};
