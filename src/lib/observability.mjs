// SPDX-License-Identifier: MIT
/**
 * OTLP-Structured Local Observability
 *
 * Provides W3C trace-context propagation, OTLP JSONL logging, and in-memory metrics histograms.
 * Local-only: zero network egress. All URL emissions use redactUrlsInText.
 * Security: crypto.randomBytes required for trace/span ID generation.
 */

import { randomBytes } from 'node:crypto';
import { redactUrlsInText } from './ssrf.mjs';
import packageJson from '../package.json' with { type: 'json' };

// W3C trace-context singleton
export const TraceContext = {
  // Generate trace ID (32 hex chars = 16 bytes)
  generateTraceId: () => randomBytes(16).toString('hex'),

  // Generate span ID (16 hex chars = 8 bytes)
  generateSpanId: () => randomBytes(8).toString('hex'),

  // Inject trace context into headers (W3C trace-context format)
  inject: (headers = {}, traceId, spanId) => {
    const tid = traceId || TraceContext.generateTraceId();
    const sid = spanId || TraceContext.generateSpanId();
    headers['traceparent'] = `00-${tid}-${sid}-01`;
    return headers;
  },

  // Extract trace context from headers
  // Guard: null headers, non-object headers, or a non-string traceparent must not throw.
  extract: (headers = {}) => {
    if (headers === null || typeof headers !== 'object' || Array.isArray(headers)) {
      return null;
    }
    const traceparent = headers['traceparent'] || headers['Traceparent'] || '';
    if (typeof traceparent !== 'string') {
      return null;
    }
    const match = traceparent.match(/^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i);
    if (match) {
      return { traceId: match[2], spanId: match[3], traceFlags: match[4] };
    }
    return null;
  },
};

// OTLP Log Record format (simplified subset of OTLP 1.0)
export function createTelemetryLogger(context = {}) {
  const logFn = (level, message, attributes = {}) => {
    const record = createOTLPLogRecord(level, message, attributes, context);
    const output = JSON.stringify(record);
    console.error(output);
  };

  return {
    log: logFn,
    info: (msg, attrs) => logFn('INFO', msg, attrs),
    warn: (msg, attrs) => logFn('WARN', msg, attrs),
    error: (msg, attrs) => logFn('ERROR', msg, attrs),
    debug: (msg, attrs) => logFn('DEBUG', msg, attrs),
  };
}

function createOTLPLogRecord(level, message, attributes, context) {
  const traceId = context.traceId || TraceContext.generateTraceId();
  const spanId = context.spanId || TraceContext.generateSpanId();

  // Redact URLs in attributes (attributes may be null)
  const redactedAttributes = {};
  for (const [key, value] of Object.entries(attributes || {})) {
    if (typeof value === 'string') {
      redactedAttributes[key] = redactUrlsInText(value);
    } else {
      redactedAttributes[key] = value;
    }
  }

  return {
    timestamp: new Date().toISOString(),
    severityNumber: severityToNumber(level),
    severityText: level,
    traceId,
    spanId,
    body: typeof message === 'string' ? redactUrlsInText(message) : message,
    attributes: redactedAttributes,
    resource: {
      'service.name': 'pagehaul',
      'service.version': packageJson.version,
      ...context.resource,
    },
  };
}

function severityToNumber(level) {
  const map = { TRACE: 1, DEBUG: 5, INFO: 9, WARN: 13, ERROR: 17, FATAL: 21 };
  return map[level] || 9;
}

// Scrape telemetry interface
// Bound on stored samples per array and on distinct tier buckets (memory safety).
const SAMPLE_CAP = 1000;
const TIER_CAP = 1000;

function _boundArray(arr) {
  if (arr.length > SAMPLE_CAP) arr.splice(0, arr.length - SAMPLE_CAP);
  return arr;
}

export function recordScrapeMetrics(telemetry) {
  // telemetry: { tier, latencyMs, outcome, qualityScore, memoryRSS, cpuMs, errorTaxonomy, url, traceId, spanId }
  const tier = telemetry.tier || 'unknown';
  const outcome = telemetry.outcome || 'unknown';

  // Object.create(null) blocks prototype-key pollution (__proto__, constructor, toString).
  if (!recordScrapeMetrics.histograms) {
    recordScrapeMetrics.histograms = Object.create(null);
  }
  if (!recordScrapeMetrics.histograms[tier]) {
    // Cardinality cap: refuse new tier buckets once the cap is reached.
    if (
      Object.keys(recordScrapeMetrics.histograms).length >= TIER_CAP &&
      !recordScrapeMetrics.histograms[tier]
    ) {
      return;
    }
    recordScrapeMetrics.histograms[tier] = {
      latencies: [],
      outcomes: Object.create(null),
      qualityScores: [],
      memoryRss: [],
      cpuMs: [],
      errorTaxonomy: Object.create(null),
    };
  }

  const h = recordScrapeMetrics.histograms[tier];
  h.latencies.push(telemetry.latencyMs);
  _boundArray(h.latencies);
  h.outcomes[outcome] = (h.outcomes[outcome] || 0) + 1;
  if (telemetry.qualityScore !== undefined) {
    h.qualityScores.push(telemetry.qualityScore);
    _boundArray(h.qualityScores);
  }
  if (telemetry.memoryRSS !== undefined) {
    h.memoryRss.push(telemetry.memoryRSS);
    _boundArray(h.memoryRss);
  }
  if (telemetry.cpuMs !== undefined) {
    h.cpuMs.push(telemetry.cpuMs);
    _boundArray(h.cpuMs);
  }
  if (telemetry.errorTaxonomy)
    h.errorTaxonomy[telemetry.errorTaxonomy] = (h.errorTaxonomy[telemetry.errorTaxonomy] || 0) + 1;
}

function escapeLabel(value) {
  // Escape at render time only; stored JSON keys are never mutated.
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

export function getMetricsSnapshot() {
  const result = { prometheus: '', json: {} };

  const histograms = recordScrapeMetrics.histograms || Object.create(null);
  result.json = histograms;

  // Prometheus format
  const lines = [
    '# HELP pagehaul_uptime_seconds Server uptime in seconds',
    '# TYPE pagehaul_uptime_seconds gauge',
    `pagehaul_uptime_seconds ${Math.floor((Date.now() - (globalThis._pagehaulStartTime || Date.now())) / 1000)}`,
  ];

  // Decide which metric families have data, so # HELP/# TYPE is emitted once per family
  // (outside the per-tier loop) rather than repeated per tier.
  const tiers = Object.entries(histograms);
  const hasLatency = tiers.some(([, h]) => h.latencies.length > 0);
  const hasOutcome = tiers.some(([, h]) => Object.keys(h.outcomes).length > 0);
  const hasQuality = tiers.some(([, h]) => h.qualityScores.length > 0);
  const hasMemory = tiers.some(([, h]) => h.memoryRss.length > 0);

  // Aggregate taxonomy totals across tiers (emitted once, outside the per-tier loop).
  const taxonomyTotals = Object.create(null);
  for (const [, h] of tiers) {
    for (const [taxonomy, count] of Object.entries(h.errorTaxonomy)) {
      taxonomyTotals[taxonomy] = (taxonomyTotals[taxonomy] || 0) + count;
    }
  }
  const hasTaxonomy = Object.keys(taxonomyTotals).length > 0;

  // Hoisted # HELP / # TYPE once per family, no {tier=...} labels on HELP lines.
  if (hasLatency) {
    lines.push('# HELP pagehaul_scrape_latency_ms Scrape latency in milliseconds');
    lines.push('# TYPE pagehaul_scrape_latency_ms gauge');
  }
  if (hasOutcome) {
    lines.push('# HELP pagehaul_scrape_outcome_total Scrape outcome count');
    lines.push('# TYPE pagehaul_scrape_outcome_total counter');
  }
  if (hasQuality) {
    lines.push('# HELP pagehaul_scrape_quality Scrape quality score');
    lines.push('# TYPE pagehaul_scrape_quality gauge');
  }
  if (hasMemory) {
    lines.push('# HELP pagehaul_scrape_memory_rss_bytes Scrape memory RSS');
    lines.push('# TYPE pagehaul_scrape_memory_rss_bytes gauge');
  }
  if (hasTaxonomy) {
    lines.push('# HELP pagehaul_error_taxonomy_total Error taxonomy count');
    lines.push('# TYPE pagehaul_error_taxonomy_total counter');
  }

  // Data lines (per tier for tiered metrics; once overall for taxonomy).
  for (const [tier, h] of tiers) {
    if (h.latencies.length > 0) {
      const sorted = [...h.latencies].sort((a, b) => a - b);
      lines.push(
        `pagehaul_scrape_latency_ms{tier="${escapeLabel(tier)}",quantile="0.5"} ${percentile(sorted, 50)}`,
      );
      lines.push(
        `pagehaul_scrape_latency_ms{tier="${escapeLabel(tier)}",quantile="0.95"} ${percentile(sorted, 95)}`,
      );
      lines.push(
        `pagehaul_scrape_latency_ms{tier="${escapeLabel(tier)}",quantile="0.99"} ${percentile(sorted, 99)}`,
      );
    }
    for (const [outcome, count] of Object.entries(h.outcomes)) {
      lines.push(
        `pagehaul_scrape_outcome_total{tier="${escapeLabel(tier)}",outcome="${escapeLabel(outcome)}"} ${count}`,
      );
    }
    if (h.qualityScores.length > 0) {
      const avgQuality = h.qualityScores.reduce((a, b) => a + b, 0) / h.qualityScores.length;
      lines.push(`pagehaul_scrape_quality{tier="${escapeLabel(tier)}"} ${avgQuality.toFixed(4)}`);
    }
    if (h.memoryRss.length > 0) {
      const avgMem = h.memoryRss.reduce((a, b) => a + b, 0) / h.memoryRss.length;
      lines.push(
        `pagehaul_scrape_memory_rss_bytes{tier="${escapeLabel(tier)}"} ${Math.round(avgMem)}`,
      );
    }
  }

  for (const [taxonomy, count] of Object.entries(taxonomyTotals)) {
    lines.push(`pagehaul_error_taxonomy_total{taxonomy="${escapeLabel(taxonomy)}"} ${count}`);
  }

  result.prometheus = lines.join('\n') + '\n';

  return result;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, idx)];
}
// Initialize start time for uptime metric
if (!globalThis._pagehaulStartTime) {
  globalThis._pagehaulStartTime = Date.now();
}
