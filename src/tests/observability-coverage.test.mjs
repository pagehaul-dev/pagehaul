// SPDX-License-Identifier: MIT
// ─── Observability Coverage Test ──────────────────────────────────────────────
// Asserts the observability surface (TraceContext, createTelemetryLogger,
// recordScrapeMetrics, getMetricsSnapshot) is present and correct —
// emitTraceEvent was deleted in Task 13 (dead code, zero production callers),
// and that all three entry points — CLI (scrape.mjs), HTTP (serve.mjs),
// MCP (lib/mcp.mjs) — import and use it. Closes the audit gap where the CLI
// entry point emitted nothing to observability.

import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import packageJson from '../package.json' with { type: 'json' };
import { createLogger } from '../lib/logger.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = dirname(__dirname); // src/

const OBS_PATH = join(SRC_ROOT, 'lib/observability.mjs');
const SCRAPE_PATH = join(SRC_ROOT, 'scrape.mjs');
const SERVE_PATH = join(SRC_ROOT, 'serve.mjs');
const MCP_PATH = join(SRC_ROOT, 'lib/mcp-protocol.mjs');

async function readSource(path) {
  return readFile(path, 'utf8');
}

// Observable module under test
let observability;
before(async () => {
  observability = await import(pathToFileURL(OBS_PATH).href);
});

describe('TraceContext (W3C trace-context)', () => {
  it('generateTraceId returns 32 lowercase hex chars', () => {
    const id = observability.TraceContext.generateTraceId();
    assert.match(id, /^[0-9a-f]{32}$/);
  });

  it('generateSpanId returns 16 lowercase hex chars', () => {
    const id = observability.TraceContext.generateSpanId();
    assert.match(id, /^[0-9a-f]{16}$/);
  });

  it('inject produces a parseable W3C traceparent', () => {
    const headers = {};
    observability.TraceContext.inject(headers, 'aa'.repeat(16), 'bb'.repeat(8));
    assert.match(headers['traceparent'], /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
  });

  it('extract round-trips an injected traceparent', () => {
    const headers = {};
    observability.TraceContext.inject(headers, 'aa'.repeat(16), 'bb'.repeat(8));
    const ctx = observability.TraceContext.extract(headers);
    assert.equal(ctx.traceId, 'aa'.repeat(16));
    assert.equal(ctx.spanId, 'bb'.repeat(8));
    assert.equal(ctx.traceFlags, '01');
  });

  it('extract returns null for malformed headers', () => {
    assert.equal(observability.TraceContext.extract({ traceparent: 'garbage' }), null);
    assert.equal(observability.TraceContext.extract({}), null);
  });
});

describe('metrics surface', () => {
  it('recordScrapeMetrics records per-tier latency and outcome', () => {
    observability.recordScrapeMetrics({
      tier: 'light',
      latencyMs: 42,
      outcome: 'ok',
      traceId: 'aa'.repeat(16),
      spanId: 'bb'.repeat(8),
    });
    const snap = observability.getMetricsSnapshot();
    assert.ok(snap.json.light, 'light tier bucket should exist');
    assert.equal(snap.json.light.outcomes.ok, 1);
    assert.equal(snap.json.light.latencies.length, 1);
    assert.equal(snap.json.light.latencies[0], 42);
  });

  it('getMetricsSnapshot returns prometheus text and json', () => {
    const snap = observability.getMetricsSnapshot();
    assert.equal(typeof snap.prometheus, 'string');
    assert.ok(snap.prometheus.includes('# HELP'));
    assert.ok(typeof snap.json === 'object');
  });

  it('recordScrapeMetrics counts error taxonomy', () => {
    observability.recordScrapeMetrics({
      tier: 'balanced',
      latencyMs: 100,
      outcome: 'error',
      errorTaxonomy: 'DNS_LOOKUP_FAILED',
    });
    const snap = observability.getMetricsSnapshot();
    assert.equal(snap.json.balanced.errorTaxonomy.DNS_LOOKUP_FAILED, 1);
  });

  it('getMcpMetricsSnapshot returns a per-tool map', async () => {
    const { getMcpMetricsSnapshot } = await import(pathToFileURL(MCP_PATH).href);
    const snap = getMcpMetricsSnapshot();
    assert.ok(typeof snap === 'object');
    assert.equal(Object.prototype.toString.call(snap), '[object Object]');
  });

  it('telemetry resource service.version matches package.json version', () => {
    const captured = [];
    const orig = console.error;
    console.error = (m) => captured.push(JSON.parse(m));
    const telemetry = observability.createTelemetryLogger({ module: 'pin' });
    telemetry.info('pin');
    console.error = orig;
    assert.equal(captured.length, 1, 'telemetry should emit exactly one record');
    assert.equal(captured[0].resource['service.version'], packageJson.version);
  });

  it('logger jsonl resource service.version matches package.json version', () => {
    const captured = [];
    const orig = console.error;
    console.error = (m) => captured.push(JSON.parse(m));
    const log = createLogger({ module: 'pin', format: 'jsonl' });
    log('pin');
    console.error = orig;
    assert.equal(captured.length, 1, 'logger should emit exactly one record');
    assert.equal(captured[0].resource['service.version'], packageJson.version);
  });
});

describe('entry points wired to observability', () => {
  it('scrape.mjs (CLI) imports observability symbols', async () => {
    const src = await readSource(SCRAPE_PATH);
    assert.ok(
      src.includes("import('./lib/observability.mjs')") ||
        src.includes("from './lib/observability.mjs'"),
      'scrape.mjs must import from lib/observability.mjs',
    );
    for (const sym of ['TraceContext', 'recordScrapeMetrics', 'createTelemetryLogger']) {
      assert.ok(src.includes(sym), `scrape.mjs must reference ${sym}`);
    }
  });

  it('serve.mjs (HTTP) imports observability symbols', async () => {
    const src = await readSource(SERVE_PATH);
    assert.ok(
      src.includes("from './lib/observability.mjs'"),
      'serve.mjs must import from lib/observability.mjs',
    );
    for (const sym of ['TraceContext', 'createTelemetryLogger']) {
      assert.ok(src.includes(sym), `serve.mjs must reference ${sym}`);
    }
  });

  it('lib/mcp-protocol.mjs (MCP) imports observability symbols', async () => {
    const src = await readSource(MCP_PATH);
    assert.ok(
      src.includes("from './observability.mjs'"),
      'lib/mcp-protocol.mjs must import from ./observability.mjs',
    );
    for (const sym of ['TraceContext', 'createTelemetryLogger']) {
      assert.ok(src.includes(sym), `lib/mcp-protocol.mjs must reference ${sym}`);
    }
  });
});
