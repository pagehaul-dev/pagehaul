// SPDX-License-Identifier: MIT
import { performance } from 'node:perf_hooks';
const { validateUrl, redactUrl, clearDnsCache } = await import('./lib/ssrf.mjs');

// SSRF validation speed (local URLs, no network DNS)
const urls = [
  'https://httpbin.org/html',
  'https://example.com/page?foo=bar&baz=1',
  'https://internal.corp:8080/api/v2/data',
  'http://192.168.1.1/admin',
  'http://[::1]/loopback',
  'https://10.0.0.1/secret',
  'https://very-long-subdomain.deeply-nested-domain.example.com/very/long/path/that/goes/on/and/on?param=value',
];

// Validate 1000 iterations of known-safe URLs (cached DNS)
clearDnsCache();
const safeUrl = 'https://httpbin.org/html';
for (let i = 0; i < 10; i++) validateUrl(safeUrl); // warm DNS cache

const iters = 10000;
const start = performance.now();
for (let i = 0; i < iters; i++) {
  validateUrl(safeUrl);
}
const elapsed = performance.now() - start;
console.log(
  `${iters} SSRF validations (cached DNS) in ${elapsed.toFixed(1)}ms = ${((elapsed / iters) * 1000).toFixed(2)}μs/validation`,
);

// Validate blocked URLs
let blockedCount = 0;
const blockedUrls = [
  'http://192.168.1.1/admin',
  'http://10.0.0.1/secret',
  'http://[::1]/loopback',
  'http://127.0.0.1:8080/internal',
];
const bStart = performance.now();
for (let i = 0; i < 1000; i++) {
  for (const u of blockedUrls) {
    try {
      validateUrl(u);
    } catch {
      blockedCount++;
    }
  }
}
const bElapsed = performance.now() - bStart;
console.log(
  `${blockedCount} blocked detections in ${bElapsed.toFixed(1)}ms = ${((bElapsed / blockedCount) * 1000).toFixed(2)}μs/detection`,
);

// redactUrl speed
const rStart = performance.now();
for (let i = 0; i < 10000; i++) redactUrl('https://user:pass@example.com/path?q=secret#frag');
console.log(`redactUrl: ${(performance.now() - rStart).toFixed(1)}ms for 10K calls`);
