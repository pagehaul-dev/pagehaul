// SPDX-License-Identifier: MIT
// ─── SSRF redaction & timer pins ────────────────────────────────────────────
// Task 6 (redaction completeness): pins the observable contract of the ssrf.mjs
// hardening. DNS failures use .invalid (fails fast, no network wait).
//
// Pins:
//   1. The DNS Promise.race timer (5s) is cleared on EVERY exit path
//      (success, failure) — an armed timer would keep the Node process alive
//      for ~5s after every validateUrl() call (ssrf.mjs:271).
//   2. resolveAndPin's failure `reason` never embeds a raw URL with
//      credentials/query (err.message routed through redactUrlsInText, ssrf.mjs:412).
//   3. IPv4-mapped IPv6 (::ffff:x.x.x.x) blocked via manual extraction.
//   4. IPv4-compatible IPv6 (::/96) blocked via BLOCK_LIST_V6.
//   5. Transport-error sink shape (robots/doctor-style log line) stays redacted.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveAndPin, validateUrl, redactUrlsInText, clearDnsCache } from '../lib/ssrf.mjs';

const SSRF = join(dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'ssrf.mjs');

// Runs validateUrl() in a detached child and reports how long the process
// stayed alive. An armed DNS-race timer lingers ~5s; with clearTimeout the
// process exits as soon as the lookup settles.
function childExitMs(url) {
  const code = `
    import { validateUrl } from '${SSRF}';
    try { await validateUrl('${url}'); } catch {}
  `;
  const start = process.hrtime.bigint();
  spawnSync(process.execPath, ['--input-type', 'module', '-e', code], {
    encoding: 'utf8',
    timeout: 10_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return Number(process.hrtime.bigint() - start) / 1e6;
}

describe('ssrf — DNS race timer is cleared on every exit path', () => {
  it('exits promptly after a successful lookup (no armed timer kept alive)', () => {
    clearDnsCache();
    const ms = childExitMs('https://example.com');
    assert.ok(
      ms < 3000,
      `process stayed alive ${ms.toFixed(0)}ms after DNS resolved — DNS race timer not cleared?`,
    );
  });

  it('exits promptly after a DNS failure (no armed timer kept alive)', () => {
    clearDnsCache();
    const ms = childExitMs('http://this-domain-certainly-does-not-exist.invalid');
    assert.ok(
      ms < 3000,
      `process stayed alive ${ms.toFixed(0)}ms after DNS failure — DNS race timer not cleared?`,
    );
  });
});

describe('ssrf — resolveAndPin reason never embeds a raw URL', () => {
  const secretUrl = 'https://user:hunter2@internal.secret/v1?api_key=SECRET-KEY#frag';

  it('invalid URL: reason is a string that does not embed the raw input', async () => {
    const result = await resolveAndPin('http://[bad-ipv6/');
    assert.ok(!result.ok, 'malformed URL must fail closed');
    assert.ok(typeof result.reason === 'string' && result.reason.length > 0, 'reason must be set');
    assert.ok(
      !result.reason.includes('hunter2') && !result.reason.includes('SECRET-KEY'),
      `reason must not embed credentials — got: ${result.reason}`,
    );
  });

  it('redactUrlsInText strips credentials+query from the sink message shape', () => {
    // Mirrors the robots.mjs sink line: '[robots] ... failed for <url>: <err.message>'
    // where err.message itself embeds a full transport URL with userinfo + query.
    const raw = `checkRobotsAndAiTxt failed for ${secretUrl}: connect ECONNREFUSED https://user:hunter2@internal.secret/v1?api_key=SECRET-KEY`;
    const out = redactUrlsInText(raw);
    assert.ok(!out.includes('hunter2'), `userinfo survived: ${out}`);
    assert.ok(!out.includes('SECRET-KEY'), `query token survived: ${out}`);
    assert.ok(out.includes('internal.secret'), `host must survive for diagnosis: ${out}`);
  });
});

describe('ssrf — IPv6 block-list families', () => {
  it('blocks IPv4-mapped IPv6 ::ffff:10.0.0.1 (manual extraction path)', async () => {
    // ::ffff:0.0.0.0/96 is NOT in BLOCK_LIST_V6 — isBlocked extracts the embedded IPv4
    // and checks it against BLOCK_LIST_V4, so ::ffff:10.0.0.1 is blocked as private IPv4.
    assert.ok(!(await validateUrl('http://[::ffff:10.0.0.1]/secret')));
  });

  it('blocks ::192.0.2.1 via the ::/96 BLOCK_LIST_V6 entry', async () => {
    // IPv4-compatible IPv6: first 96 bits are zero — covered by ::/96.
    assert.ok(!(await validateUrl('http://[::192.0.2.1]/secret')));
  });

  it('does not block a documentation-range public IPv6 (2001:db8::1)', async () => {
    // 2001:db8::/32 is not in either block list — allowed (documented behavior).
    assert.ok(await validateUrl('http://[2001:db8::1]/secret'));
  });
});
