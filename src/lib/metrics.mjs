// SPDX-License-Identifier: MIT
// ─── PROMETHEUS METRICS ─────────────────────────────────────────────────────
// Lightweight metrics tracking for /metrics endpoint.
// why: audit #1 gap — no runtime observability. Extracted from serve.mjs to keep
// it under 500-line soft cap.
// Extended with OTLP histograms from observability.mjs

import {
  recordScrapeMetrics as obsRecordScrapeMetrics,
  getMetricsSnapshot as obsGetMetricsSnapshot,
} from './observability.mjs';

const _startTime = Date.now();
const _counts = { ok: 0, error: 0 };

export function recordScrape(outcome) {
  if (outcome === 'ok') _counts.ok++;
  else _counts.error++;
}

function getMetricsSnapshot(activeScrapes) {
  return {
    uptimeSeconds: Math.floor((Date.now() - _startTime) / 1000),
    requestsOk: _counts.ok,
    requestsError: _counts.error,
    activeScrapes,
    rssBytes: process.memoryUsage().rss,
  };
}

// Pure snapshot helper: combines base metrics with observability histograms
// without touching req/res. Used by /metrics?format=json so the handler never
// calls handleMetricsResponse with dummy {}/{} arguments.
export function getCombinedMetricsSnapshot(activeScrapes) {
  const obsSnapshot = obsGetMetricsSnapshot();
  const baseSnapshot = getMetricsSnapshot(activeScrapes);
  return {
    json: {
      ...baseSnapshot,
      histograms: obsSnapshot.json,
    },
  };
}

export function handleMetricsResponse(req, res, activeScrapes) {
  const url = new URL(req.url || '/', 'http://localhost');
  const format = url.searchParams.get('format') || 'prometheus';

  if (format === 'json') {
    const obsSnapshot = obsGetMetricsSnapshot();
    const baseSnapshot = getMetricsSnapshot(activeScrapes);
    const combined = {
      ...baseSnapshot,
      histograms: obsSnapshot.json,
    };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(combined, null, 2));
    return;
  }

  // Prometheus format - combine base metrics with observability histograms
  const s = getMetricsSnapshot(activeScrapes);
  const obs = obsGetMetricsSnapshot();
  const lines = [
    '# HELP pagehaul_requests_total Total requests by outcome',
    '# TYPE pagehaul_requests_total counter',
    `pagehaul_requests_total{status="ok"} ${s.requestsOk}`,
    `pagehaul_requests_total{status="error"} ${s.requestsError}`,
    '# HELP pagehaul_active_scrapes Currently active scrape operations',
    '# TYPE pagehaul_active_scrapes gauge',
    `pagehaul_active_scrapes ${s.activeScrapes}`,
    '# HELP pagehaul_memory_rss_bytes Process RSS memory',
    '# TYPE pagehaul_memory_rss_bytes gauge',
    `pagehaul_memory_rss_bytes ${s.rssBytes}`,
    obs.prometheus,
  ];
  res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
  res.end(lines.join('\n') + '\n');
}

// Re-export observability functions for external use
export { obsRecordScrapeMetrics as recordScrapeMetrics };
