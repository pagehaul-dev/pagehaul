// SPDX-License-Identifier: MIT
// why: pins the §32 compliance-remediation reword claims (2026-12-03) —
// each asserts a willfulness-narrative string is GONE from the shipped docs.
// A regression reintroducing any of these strings must go RED here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..', '..');

const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

test('README contains no "cannot be disabled at runtime" claim (N-1)', () => {
  const readme = read('README.md');
  assert.ok(
    !readme.includes('cannot be disabled at runtime'),
    'README must not claim safeguards cannot be disabled — four opt-outs ship',
  );
  assert.ok(
    readme.includes('enabled by default and configurable at runtime'),
    'README must state the defaults are configurable',
  );
});

test('--google-search referer forgery is fully deleted (F-4/N-4)', () => {
  // why: referer forgery misrepresents the operator; the honest path is --header "Referer: ...".
  for (const rel of [
    'src/lib/fetch-light.mjs',
    'src/lib/args.mjs',
    'src/lib/cli-scrape.mjs',
    'src/lib/scrape.mjs',
  ]) {
    assert.ok(!read(rel).includes('googleSearch'), `${rel} must not reference googleSearch`);
  }
  assert.ok(!read('src/lib/args.mjs').includes("'google-search'"), 'flag must be gone from args');
  assert.ok(
    !read('docs/TROUBLESHOOTING.md').includes('--google-search'),
    'docs must not advise the flag',
  );
});

test('content-block suggestion does not advise bypassing (F-1)', () => {
  const fc = read('src/lib/failure-classifier.mjs');
  assert.ok(!fc.includes('to bypass challenge'), 'suggestion must not say "bypass"');
  assert.ok(fc.includes('does not solve CAPTCHAs'), 'suggestion must state the honest posture');
});

test('README privacy discloses watch + domain-intel retention (F-8/F-9)', () => {
  const readme = read('README.md');
  assert.ok(
    readme.includes('ai.txt is read as an additional opt-out signal'),
    'RFC attribution must be correct',
  );
  assert.ok(readme.includes('~/.pagehaul/watch/'), 'watch hash retention must be disclosed');
  assert.ok(
    readme.includes('~/.pagehaul/domain-intel.json'),
    'domain-intel retention must be disclosed',
  );
});

test('HTTP tiers default to the honest pagehaul UA (T6)', async () => {
  // why: an honest UA on HTTP tiers removes the misrepresentation; rotation is opt-in.
  const { getHonestUA } = await import('../lib/ua.mjs');
  assert.match(
    getHonestUA(),
    /^pagehaul\/\d+\.\d+\.\d+ \(\+https:\/\/github\.com\/pagehaul-dev\/pagehaul\)$/,
  );
  const fl = read('src/lib/fetch-light.mjs');
  assert.ok(
    fl.includes('options.rotateUA ? matchUAVersion(randomUA()) : getHonestUA()'),
    'fetch-light default UA must be the honest UA',
  );
  // DEFAULT_USER_AGENT survives ONLY in the import + the explicit --tls-profile=chrome branch
  assert.equal(fl.split('DEFAULT_USER_AGENT').length - 1, 2, 'browser UA only for tls-profile');
  // browser tiers keep a real browser UA — TLS/UA mismatch is itself a detection signal
  assert.ok(
    read('src/lib/browser-extract.mjs').includes('rotateUA === false'),
    'browser default must stay a real browser UA',
  );
});

test('--no-rate-limit is blocked in production (N-3)', async () => {
  // why: rate limiting is a shipped default; the flag is dev/testing only
  // (mirrors the PAGEHAUL_SSRF_BYPASS NODE_ENV gate). In-process through the
  // public runScrape — the gate throws before any fetch, so no spawn env
  // inheritance and no DNS dependency (a spawn pin proved env-sensitive in
  // the full suite; the gate itself is deterministic).
  const { runScrape } = await import('../lib/cli-handlers.mjs');
  const saved = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await assert.rejects(
      runScrape('https://example.com', 'auto', 'markdown', {
        noRateLimit: true,
        checkRobots: false,
      }),
      /--no-rate-limit is not allowed in "production"/,
    );
  } finally {
    if (saved === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = saved;
  }
});
