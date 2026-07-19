// SPDX-License-Identifier: MIT
// ─── PROMETHEUS METRICS ─────────────────────────────────────────────────────
// Lightweight metrics tracking for /metrics endpoint.
// why: audit #1 gap — no runtime observability. Extracted from serve.mjs to keep
// it under 500-line soft cap.

const _startTime = Date.now();
const _counts = { ok: 0, error: 0 };

export function recordScrape(outcome) {
  if (outcome === 'ok') _counts.ok++;
  else _counts.error++;
}

export function getMetricsSnapshot(activeScrapes) {
  return {
    uptimeSeconds: Math.floor((Date.now() - _startTime) / 1000),
    requestsOk: _counts.ok,
    requestsError: _counts.error,
    activeScrapes,
    rssBytes: process.memoryUsage().rss,
  };
}

export function handleMetricsResponse(_req, res, activeScrapes) {
  const s = getMetricsSnapshot(activeScrapes);
  const lines = [
    '# HELP pagehaul_uptime_seconds Server uptime in seconds',
    '# TYPE pagehaul_uptime_seconds gauge',
    `pagehaul_uptime_seconds ${s.uptimeSeconds}`,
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
  ];
  res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
  res.end(lines.join('\n') + '\n');
}
