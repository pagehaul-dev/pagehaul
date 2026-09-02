// SPDX-License-Identifier: MIT
import { performance } from 'node:perf_hooks';
const { isTrackerDomain } = await import('./lib/ad-blocklist.mjs');

// Import time already paid. Measure lookup speed.
const sizes = [
  'doubleclick.net',
  'google-analytics.com',
  'facebook.com',
  'example.com',
  'github.com',
  'cdn.shopify.com',
  'a.b.c.d.e.tracking.example.co.uk',
];
const lookups = 50000;
const start = performance.now();
for (let i = 0; i < lookups; i++) {
  for (const d of sizes) await isTrackerDomain(d);
}
const elapsed = performance.now() - start;
const total = lookups * sizes.length;
console.log(
  `${total} lookups in ${elapsed.toFixed(1)}ms = ${((elapsed / total) * 1000).toFixed(3)}μs/lookup`,
);
for (const d of sizes) {
  console.log(`  ${d}: ${(await isTrackerDomain(d)) ? 'BLOCKED' : 'allowed'}`);
}
