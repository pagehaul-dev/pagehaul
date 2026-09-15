// SPDX-License-Identifier: MIT
// Warm-pool liveness probe helper — E2E only.
// why: _warmPool is module-private; this script runs in a subprocess to expose
// the warm browser's PID so the parent test can kill it out-of-band.
import { scrapeUrl } from '../../lib/scrape.mjs';
import { closeWarmPool } from '../../lib/browser.mjs';

const [action, port] = process.argv.slice(2);

async function runScrape(p) {
  return scrapeUrl(`http://127.0.0.1:${p}/`, 'balanced', 'markdown', { timeout: 15_000 });
}

if (action === 'scrape') {
  // Single scrape — populates warm pool then exits
  const result = await runScrape(port);
  await closeWarmPool();
  process.stdout.write(JSON.stringify({ ok: true, length: (result.content || '').length }));
} else if (action === 'warm-kill-probe') {
  // Scrape to populate warm pool, kill that specific Chromium via SIGKILL,
  // then scrape again — probe should detect dead browser, return null, fresh launch
  await runScrape(port);
  // Find Chromium child process PID — Playwright headless_shell processes
  const { execFileSync } = await import('node:child_process');
  let pids = [];
  try {
    const out = execFileSync('pgrep', ['-f', 'headless_shell|chrome-headless-shell'], {
      encoding: 'utf8',
    });
    pids = out.trim().split('\n').filter(Boolean).map(Number);
  } catch {
    // no chromium found
  }
  // Kill only Chromium child processes (NOT node processes)
  for (const pid of pids) {
    try {
      process.kill(pid, 9);
    } catch {
      /* already dead */
    }
  }
  // Third scrape: warm pool probe should detect dead browser, return null, launch fresh
  const result = await runScrape(port);
  await closeWarmPool();
  process.stdout.write(
    JSON.stringify({ ok: true, length: (result.content || '').length, killed: pids.length }),
  );
} else {
  process.stderr.write(`unknown action: ${action}`);
  process.exit(1);
}
