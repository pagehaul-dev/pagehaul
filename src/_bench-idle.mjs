// SPDX-License-Identifier: MIT
globalThis.gc?.();
const bare = process.memoryUsage().rss;
const { formatOutput } = await import('./lib/format.mjs');
const { autoEscalate, getRetryCount } = await import('./lib/engine.mjs');
const { validateUrl, redactUrl } = await import('./lib/ssrf.mjs');
const { isTrackerDomain } = await import('./lib/ad-blocklist.mjs');
globalThis.gc?.();
const after = process.memoryUsage().rss;
console.log(`Bare Node.js RSS: ${Math.round(bare / 1024 / 1024)}MB`);
console.log(`After lib import RSS: ${Math.round(after / 1024 / 1024)}MB`);
console.log(`Library cost: ${Math.round((after - bare) / 1024 / 1024)}MB`);
