// SPDX-License-Identifier: MIT
import { performance } from 'node:perf_hooks';

// Measure actual HTTP tier performance with real network
console.log('=== ULTRALIGHT TIER (impit) ===');
const ultralightTimes = [];
for (let i = 0; i < 5; i++) {
  const start = performance.now();
  try {
    const { execSync } = await import('node:child_process');
    execSync(
      'node ./scrape.mjs scrape https://httpbin.org/get --tier=ultralight --format=markdown 2>/dev/null | wc -c',
      { timeout: 30000, cwd: '/home/light/projects/pagehaul/src' },
    );
  } catch {
    /* bench: ignore transient network failures */
  }
  const elapsed = performance.now() - start;
  ultralightTimes.push(elapsed);
  console.log(`  Run ${i + 1}: ${elapsed.toFixed(0)}ms`);
}
const avgUltra = ultralightTimes.reduce((a, b) => a + b) / ultralightTimes.length;
console.log(
  `  Average: ${avgUltra.toFixed(0)}ms, p95: ${ultralightTimes.sort((a, b) => a - b)[3]?.toFixed(0)}ms`,
);

console.log('\n=== LIGHT TIER (native fetch) ===');
const lightTimes = [];
for (let i = 0; i < 5; i++) {
  const start = performance.now();
  try {
    const { execSync } = await import('node:child_process');
    execSync(
      'node ./scrape.mjs scrape https://httpbin.org/get --tier=light --format=markdown 2>/dev/null | wc -c',
      { timeout: 30000, cwd: '/home/light/projects/pagehaul/src' },
    );
  } catch {
    /* bench: ignore transient network failures */
  }
  const elapsed = performance.now() - start;
  lightTimes.push(elapsed);
  console.log(`  Run ${i + 1}: ${elapsed.toFixed(0)}ms`);
}
const avgLight = lightTimes.reduce((a, b) => a + b) / lightTimes.length;
console.log(
  `  Average: ${avgLight.toFixed(0)}ms, p95: ${lightTimes.sort((a, b) => a - b)[3]?.toFixed(0)}ms`,
);
