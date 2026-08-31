// SPDX-License-Identifier: MIT
// Benchmark: CLI startup time (import-to-ready)
const timings = [];
for (let i = 0; i < 3; i++) {
  const { execSync } = await import('node:child_process');
  const start = performance.now();
  try {
    // Time a minimal scrape command (will fail on URL but measures import time)
    execSync(
      'timeout 10 node ./scrape.mjs scrape https://httpbin.org/get --tier=ultralight --format=markdown 2>/dev/null || true',
      { timeout: 15000, cwd: '/home/light/projects/pagehaul/src' },
    );
  } catch {
    /* bench: startup failure is the measurement */
  }
  const elapsed = performance.now() - start;
  timings.push(elapsed);
  console.log(`Startup+scrape run ${i + 1}: ${elapsed.toFixed(0)}ms`);
}
console.log(`Average: ${(timings.reduce((a, b) => a + b) / timings.length).toFixed(0)}ms`);
