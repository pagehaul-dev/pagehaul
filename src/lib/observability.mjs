// SPDX-License-Identifier: MIT
/**
 * OTLP-Structured Local Observability
 *
 * Provides W3C trace-context propagation, OTLP JSONL logging, and in-memory metrics histograms.
 * Local-only: zero network egress. All URL emissions use redactUrlsInText.
 * Security: crypto.randomBytes required for trace/span ID generation.
 */

import { randomBytes } from 'node:crypto';
import { createLogger } from './logger.mjs';
import { redactUrlsInText } from './ssrf.mjs';

// W3C trace-context singleton
export const TraceContext = {
  // Generate trace ID (32 hex chars = 16 bytes)
  generateTraceId: () => {
    if (typeof randomBytes !== 'function') {
      throw new Error(
        'crypto.randomBytes unavailable — TraceContext requires Node.js crypto module',
      );
    }
    return randomBytes(16).toString('hex');
  },

  // Generate span ID (16 hex chars = 8 bytes)
  generateSpanId: () => {
    if (typeof randomBytes !== 'function') {
      throw new Error(
        'crypto.randomBytes unavailable — TraceContext requires Node.js crypto module',
      );
    }
    return randomBytes(8).toString('hex');
  },

  // Inject trace context into headers (W3C trace-context format)
  inject: (headers = {}, traceId, spanId) => {
    const tid = traceId || TraceContext.generateTraceId();
    const sid = spanId || TraceContext.generateSpanId();
    headers['traceparent'] = `00-${tid}-${sid}-01`;
    return headers;
  },

  // Extract trace context from headers
  extract: (headers = {}) => {
    const traceparent = headers['traceparent'] || headers['Traceparent'] || '';
    const match = traceparent.match(/^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i);
    if (match) {
      return { traceId: match[2], spanId: match[3], traceFlags: match[4] };
    }
    return null;
  },
};

// OTLP Log Record format (simplified subset of OTLP 1.0)
export function createTelemetryLogger(context = {}) {
  const baseLogger = createLogger({ module: context.module || 'obs', ...context });

  const logFn = (level, message, attributes = {}) => {
    const record = createOTLPLogRecord(level, message, attributes, context);
    const output = JSON.stringify(record);
    if (context.output === 'file' && context.filePath) {
      console.error(output);
    } else {
      console.error(output);
    }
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

  // Redact URLs in attributes
  const redactedAttributes = {};
  for (const [key, value] of Object.entries(attributes)) {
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
      'service.version': '1.0.0',
      ...context.resource,
    },
  };
}

function severityToNumber(level) {
  const map = { TRACE: 1, DEBUG: 5, INFO: 9, WARN: 13, ERROR: 17, FATAL: 21 };
  return map[level] || 9;
}

// Scrape telemetry interface
export function recordScrapeMetrics(telemetry) {
  // telemetry: { tier, latencyMs, outcome, qualityScore, memoryRSS, cpuMs, errorTaxonomy, url, traceId, spanId }
  const tier = telemetry.tier || 'unknown';
  const outcome = telemetry.outcome || 'unknown';

  // Initialize histogram buckets if needed
  if (!recordScrapeMetrics.histograms) {
    recordScrapeMetrics.histograms = {};
  }
  if (!recordScrapeMetrics.histograms[tier]) {
    recordScrapeMetrics.histograms[tier] = {
      latencies: [],
      outcomes: {},
      qualityScores: [],
      memoryRss: [],
      cpuMs: [],
      errorTaxonomy: {},
    };
  }

  const h = recordScrapeMetrics.histograms[tier];
  h.latencies.push(telemetry.latencyMs);
  h.outcomes[outcome] = (h.outcomes[outcome] || 0) + 1;
  if (telemetry.qualityScore !== undefined) h.qualityScores.push(telemetry.qualityScore);
  if (telemetry.memoryRSS !== undefined) h.memoryRss.push(telemetry.memoryRSS);
  if (telemetry.cpuMs !== undefined) h.cpuMs.push(telemetry.cpuMs);
  if (telemetry.errorTaxonomy)
    h.errorTaxonomy[telemetry.errorTaxonomy] = (h.errorTaxonomy[telemetry.errorTaxonomy] || 0) + 1;
}

export function getMetricsSnapshot() {
  const result = { prometheus: '', json: {} };

  // Prometheus format
  const lines = [
    '# HELP pagehaul_uptime_seconds Server uptime in seconds',
    '# TYPE pagehaul_uptime_seconds gauge',
    `pagehaul_uptime_seconds ${Math.floor((Date.now() - (globalThis._pagehaulStartTime || Date.now())) / 1000)}`,
  ];

  if (recordScrapeMetrics.histograms) {
    for (const [tier, h] of Object.entries(recordScrapeMetrics.histograms)) {
      if (h.latencies.length > 0) {
        const sorted = [...h.latencies].sort((a, b) => a - b);
        const p50 = percentile(sorted, 50);
        const p95 = percentile(sorted, 95);
        const p99 = percentile(sorted, 99);

        lines.push(
          `# HELP pagehaul_scrape_latency_ms{tier="${tier}"} Scrape latency in milliseconds`,
        );
        lines.push(`# TYPE pagehaul_scrape_latency_ms gauge`);
        lines.push(`pagehaul_scrape_latency_ms{tier="${tier}",quantile="0.5"} ${p50}`);
        lines.push(`pagehaul_scrape_latency_ms{tier="${tier}",quantile="0.95"} ${p95}`);
        lines.push(`pagehaul_scrape_latency_ms{tier="${tier}",quantile="0.99"} ${p99}`);

        for (const [outcome, count] of Object.entries(h.outcomes)) {
          lines.push(
            `# HELP pagehaul_scrape_outcome_total{tier="${tier}",outcome="${outcome}"} Scrape outcome count`,
          );
          lines.push(`# TYPE pagehaul_scrape_outcome_total counter`);
          lines.push(`pagehaul_scrape_outcome_total{tier="${tier}",outcome="${outcome}"} ${count}`);
        }

        if (h.qualityScores.length > 0) {
          const avgQuality = h.qualityScores.reduce((a, b) => a + b, 0) / h.qualityScores.length;
          lines.push(`# HELP pagehaul_scrape_quality{tier="${tier}"} Scrape quality score`);
          lines.push(`# TYPE pagehaul_scrape_quality gauge`);
          lines.push(`pagehaul_scrape_quality{tier="${tier}"} ${avgQuality.toFixed(4)}`);
        }

        if (h.memoryRss.length > 0) {
          const avgMem = h.memoryRss.reduce((a, b) => a + b, 0) / h.memoryRss.length;
          lines.push(`# HELP pagehaul_scrape_memory_rss_bytes{tier="${tier}"} Scrape memory RSS`);
          lines.push(`# TYPE pagehaul_scrape_memory_rss_bytes gauge`);
          lines.push(`pagehaul_scrape_memory_rss_bytes{tier="${tier}"} ${Math.round(avgMem)}`);
        }

        for (const [taxonomy, count] of Object.entries(h.errorTaxonomy)) {
          lines.push(
            `# HELP pagehaul_error_taxonomy_total{taxonomy="${taxonomy}"} Error taxonomy count`,
          );
          lines.push(`# TYPE pagehaul_error_taxonomy_total counter`);
          lines.push(`pagehaul_error_taxonomy_total{taxonomy="${taxonomy}"} ${count}`);
        }
      }
    }
  }

  result.prometheus = lines.join('\n') + '\n';
  result.json = recordScrapeMetrics.histograms || {};

  return result;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, idx)];
}

// Trace event emission
export function emitTraceEvent(event) {
  // event: { type, traceId, spanId, timestamp, attributes }
  const logger = createTelemetryLogger({ module: 'trace' });
  const attributes = { ...event.attributes };

  // Ensure URL attributes are redacted
  for (const key of Object.keys(attributes)) {
    if (typeof attributes[key] === 'string' && (key.includes('url') || key.includes('URL'))) {
      attributes[key] = redactUrlsInText(attributes[key]);
    }
  }

  logger.log('DEBUG', `trace:${event.type}`, {
    traceId: event.traceId,
    spanId: event.spanId,
    timestamp: event.timestamp,
    ...attributes,
  });
}

// Initialize start time for uptime metric
if (!globalThis._pagehaulStartTime) {
  globalThis._pagehaulStartTime = Date.now();
}
