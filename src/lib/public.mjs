// SPDX-License-Identifier: MIT
// ─── PUBLIC FACADE FOR SERVE.MJS ───────────────────────────────────────────────
// Exports the route listing for the HTTP server — consumed by scrape.mjs help
// and any programmatic consumers. Keeps serve.mjs thin (entry point only).

/**
 * HTTP server routes exposed by serve.mjs.
 * Each entry: { method, path, description, authRequired }
 */
export const HTTP_ROUTES = [
  { method: 'GET', path: '/', description: 'Root endpoint — service info', authRequired: false },
  { method: 'GET', path: '/health', description: 'Health check', authRequired: false },
  { method: 'GET', path: '/metrics', description: 'Prometheus-style metrics', authRequired: true },
  {
    method: 'GET',
    path: '/scrape',
    description: 'Scrape a single URL (query: url, tier, format, ...)',
    authRequired: true,
  },
  {
    method: 'GET',
    path: '/crawl',
    description: 'Best-first crawl (query: url, depth, maxPages, ...)',
    authRequired: true,
  },
  {
    method: 'GET',
    path: '/extract',
    description: 'Extract structured data (query: url, extract=spec)',
    authRequired: true,
  },
  {
    method: 'GET',
    path: '/map',
    description: 'Fetch sitemap/robots and return discovered URLs',
    authRequired: true,
  },
  {
    method: 'GET',
    path: '/watch',
    description: 'Single-shot content change detection (query: url, selector)',
    authRequired: true,
  },
];

/**
 * Get routes formatted for CLI help output.
 * @returns {string} Multi-line string for console.error
 */
export function formatRoutesForHelp() {
  return HTTP_ROUTES.map(
    (r) =>
      `  ${r.method} ${r.path.padEnd(18)} ${r.description}${r.authRequired ? ' (auth required)' : ''}`,
  ).join('\n');
}
