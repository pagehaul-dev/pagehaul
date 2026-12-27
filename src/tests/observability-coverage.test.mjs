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

// ─── Bug-guard pins (fix/mcp-observability-retry-guards) ─────────────────────

describe('observability bug guards', () => {
  it('recordScrapeMetrics caps arrays at 1000 samples per tier', () => {
    // 'cap-tier' is unique to this test so earlier describes' use of 'light'/'balanced'
    // does not skew the counts (all describe blocks share the histograms singleton).
    for (let i = 0; i < 1500; i++) {
      observability.recordScrapeMetrics({
        tier: 'cap-tier',
        latencyMs: i,
        outcome: 'ok',
      });
    }
    const snap = observability.getMetricsSnapshot();
    assert.equal(snap.json['cap-tier'].latencies.length, 1000, 'latencies capped at 1000');
    assert.equal(snap.json['cap-tier'].outcomes.ok, 1500, 'outcome counter not capped');
    assert.equal(
      snap.json['cap-tier'].latencies[0],
      500,
      'oldest 500 dropped, window keeps newest 1000 (500..1499)',
    );
  });

  it('recordScrapeMetrics is safe against prototype keys (__proto__, constructor, toString)', () => {
    observability.recordScrapeMetrics({
      tier: '__proto__',
      latencyMs: 1,
      outcome: 'constructor',
      errorTaxonomy: 'toString',
    });
    // Must not throw; prototype keys are stored as own keys (Object.create(null)),
    // so Object.prototype is not polluted.
    const snap = observability.getMetricsSnapshot();
    assert.ok(snap.json['__proto__'], '__proto__ tier stored as own key, not prototype');
    assert.equal(snap.json['__proto__'].outcomes.constructor, 1);
    assert.equal(snap.json['__proto__'].errorTaxonomy.toString, 1);
  });

  it('Prometheus label escaping (backslash, quote, newline) does not mutate stored keys', () => {
    observability.recordScrapeMetrics({
      tier: 'bad\\tier",',
      latencyMs: 10,
      outcome: 'ok',
    });
    const snap = observability.getMetricsSnapshot();
    // Stored JSON key is NOT mutated (raw backslash and quote preserved in storage).
    const badTier = 'bad\\tier",';
    assert.equal(snap.json[badTier].latencies[0], 10);
    // Rendered label escapes backslash, quote at render time only.
    const renderedBadTier = 'pagehaul_scrape_latency_ms{tier="bad\\\\tier\\","';
    assert.ok(snap.prometheus.includes(renderedBadTier));
    assert.ok(!snap.prometheus.includes('tier="bad\\tier",'), 'raw backslash not emitted');
    assert.ok(
      !snap.prometheus.includes(`tier="bad` + String.fromCharCode(10)),
      'raw newline not emitted',
    );

    observability.recordScrapeMetrics({
      tier: 'new\nline',
      latencyMs: 1,
      outcome: 'ok',
    });
    const snap2 = observability.getMetricsSnapshot();
    // Stored key keeps the raw newline.
    assert.equal(snap2.json['new\nline'].latencies[0], 1);
    // Rendered label escapes the newline (real newline char -> backslash-n literal).
    assert.ok(snap2.prometheus.includes('pagehaul_scrape_latency_ms{tier="new\\nline"'));
    assert.ok(!snap2.prometheus.includes('tier="new\n'), 'raw newline not emitted');
  });

  it('getMetricsSnapshot emits # HELP / # TYPE once per family (not per tier)', () => {
    observability.recordScrapeMetrics({ tier: 'light', latencyMs: 1, outcome: 'ok' });
    observability.recordScrapeMetrics({ tier: 'balanced', latencyMs: 2, outcome: 'error' });
    const snap = observability.getMetricsSnapshot();
    const helpLatency = (snap.prometheus.match(/# HELP pagehaul_scrape_latency_ms/g) || []).length;
    const typeLatency = (snap.prometheus.match(/# TYPE pagehaul_scrape_latency_ms/g) || []).length;
    assert.equal(helpLatency, 1, '# HELP emitted once for latency family');
    assert.equal(typeLatency, 1, '# TYPE emitted once for latency family');
    // HELP lines carry no {tier=...} label.
    assert.ok(!snap.prometheus.includes('# HELP pagehaul_scrape_latency_ms{tier='));
  });

  it('pagehaul_error_taxonomy_total emitted once (aggregated across tiers)', () => {
    const tax = 'BUG_GUARD_TAXONOMY';
    observability.recordScrapeMetrics({
      tier: 'light',
      latencyMs: 1,
      outcome: 'error',
      errorTaxonomy: tax,
    });
    observability.recordScrapeMetrics({
      tier: 'balanced',
      latencyMs: 2,
      outcome: 'error',
      errorTaxonomy: tax,
    });
    const snap = observability.getMetricsSnapshot();
    const lines = snap.prometheus.split('\n');
    const taxonomyData = lines.filter((l) => l.includes(`taxonomy="${tax}"`));
    assert.equal(taxonomyData.length, 1, 'taxonomy emitted once overall');
    assert.match(
      taxonomyData[0],
      new RegExp(`pagehaul_error_taxonomy_total\\{taxonomy="${tax}"\\} 2`),
    );
  });

  it('pagehaul_uptime_seconds emitted in standalone getMetricsSnapshot', () => {
    const snap = observability.getMetricsSnapshot();
    assert.ok(snap.prometheus.includes('# HELP pagehaul_uptime_seconds'));
    assert.ok(snap.prometheus.includes('# TYPE pagehaul_uptime_seconds gauge'));
    assert.match(snap.prometheus, /pagehaul_uptime_seconds \d+/);
  });

  it('TraceContext.extract(null / array / non-string traceparent) does not throw', () => {
    assert.equal(observability.TraceContext.extract(null), null);
    assert.equal(observability.TraceContext.extract(['traceparent=x']), null);
    assert.equal(observability.TraceContext.extract({ traceparent: 123 }), null);
    assert.equal(observability.TraceContext.extract({}), null);
    assert.equal(observability.TraceContext.extract({ traceparent: 'garbage' }), null);
  });

  it('createOTLPLogRecord against attributes: null does not throw', () => {
    const telemetry = observability.createTelemetryLogger({ module: 'pin' });
    const orig = console.error;
    let captured = null;
    console.error = (m) => {
      captured = JSON.parse(m);
    };
    telemetry.info('msg', null);
    console.error = orig;
    // null attributes -> empty attributes object, no throw, body intact.
    assert.deepEqual(captured.attributes, {});
    assert.equal(captured.body, 'msg');
  });

  // Runs LAST because it fills the tier bucket cap (1000), which would block
  // every earlier test that adds a new tier to the shared histograms singleton.
  it('recordScrapeMetrics caps tier buckets at 1000 distinct tiers', () => {
    const before = Object.keys(observability.getMetricsSnapshot().json).length;
    for (let i = 0; i < 1200; i++) {
      observability.recordScrapeMetrics({
        tier: `tier-${i}`,
        latencyMs: 1,
        outcome: 'ok',
      });
    }
    const after = Object.keys(observability.getMetricsSnapshot().json).length;
    assert.ok(after <= 1000, `tier buckets exceeded cap: ${after}`);
    assert.ok(after > before, 'some new buckets were accepted before the cap');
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
