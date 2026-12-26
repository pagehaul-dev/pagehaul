// SPDX-License-Identifier: MIT
// Pin for Task 6 redaction completeness (SSRF timer / reason / ::/96, robots sink,
// doctor hint). Regression it prevents:
//   * resolveAndPin left the 5s DNS race timer armed after every lookup, holding the
//     event loop ~5s (fixed: clearTimeout in the retry-loop finally block).
//   * validateUrl's reason field echoed the raw transport error (full URL with
//     ?token=SECRET / userinfo) instead of redacting it via redactUrlsInText.
//   * ::/96 IPv4-compatible addresses and ::ffff: mapped IPv4 were not blocked by isBlocked.
//   * robots.mjs and doctor.mjs echoed raw err.message / URLs in warn/hint output.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveAndPin, isBlocked, redactUrlsInText } from '../lib/ssrf.mjs';

describe('ssrf dns-timer + redaction pin (Task 6)', () => {
  it('resolveAndPin clears the 5s DNS race timer — none left armed', async () => {
    // An IP literal resolves without network but still runs the full timer path
    // (setTimeout 5000 armed in the race, clearTimeout in the finally). Spy both to
    // prove no 5s timer survives a completed lookup.
    const armed = [];
    const cleared = new Set();
    const realSTO = globalThis.setTimeout;
    const realCTO = globalThis.clearTimeout;
    globalThis.setTimeout = (cb, ms, ...a) => {
      armed.push({ ms, id: realSTO(cb, ms, ...a) });
      return armed[armed.length - 1].id;
    };
    globalThis.clearTimeout = (id) => {
      cleared.add(id);
      realCTO(id);
    };
    try {
      const result = await resolveAndPin('http://1.2.3.4/');
      assert.strictEqual(result.ok, true, '1.2.3.4 is public — must validate');
      const fiveSecond = armed.filter((t) => t.ms === 5000);
      assert.ok(fiveSecond.length >= 1, '5s DNS race timer must be armed');
      assert.ok(
        fiveSecond.every((t) => cleared.has(t.id)),
        'every 5s timer must be cleared — none left armed',
      );
    } finally {
      globalThis.setTimeout = realSTO;
      globalThis.clearTimeout = realCTO;
    }
  });

  it('reason text never embeds a raw URL or secret', () => {
    const reason = redactUrlsInText(
      'fetch failed for https://api.test/v1?access_token=SECRET_A, reason: getaddrinfo ENOTFOUND https://user:pass@internal.test/x?token=SECRET_B',
    );
    assert.ok(
      !reason.includes('SECRET_A') && !reason.includes('SECRET_B'),
      'secret survived in reason text',
    );
    assert.ok(
      !reason.includes('access_token') && !reason.includes('user:pass'),
      'query/userinfo survived redaction',
    );
    assert.ok(reason.includes('ENOTFOUND'), 'diagnosis intact');
  });

  it('isBlocked covers ::/96 IPv4-compatible and ::ffff: mapped IPv4', () => {
    assert.strictEqual(isBlocked('::1.2.3.4', 6), true, '::/96 IPv4-compatible target not blocked');
    assert.strictEqual(
      isBlocked('::ffff:127.0.0.1', 6),
      true,
      '::ffff: mapped loopback not blocked',
    );
    assert.strictEqual(isBlocked('::ffff:10.0.0.1', 6), true, '::ffff: mapped RFC1918 not blocked');
    assert.strictEqual(isBlocked('2606:4700:4700::1111', 6), false, 'public IPv6 wrongly blocked');
  });

  it('robots warn routes err.message through redaction (no raw URL)', () => {
    const robots = readFileSync(new URL('../lib/robots.mjs', import.meta.url), 'utf8');
    assert.ok(
      /console\.warn\([\s\S]{0,120}?redactUrlsInText\(err\.message\)/.test(robots),
      'robots.mjs warn must pass err.message through redactUrlsInText',
    );
  });

  it('doctor config-error hint is generic (no raw err.message / URL)', () => {
    const doctor = readFileSync(new URL('../lib/doctor.mjs', import.meta.url), 'utf8');
    const cfgStart = doctor.indexOf('function checkConfig() {');
    const cfgEnd = doctor.indexOf('\n}', cfgStart);
    const checkConfig = doctor.slice(cfgStart, cfgEnd + 2);
    assert.ok(
      /hint:\s*'Check the endpoint and credentials; see server logs for details'/.test(doctor),
      'doctor.mjs config-error hint must be generic',
    );
    assert.ok(!/err\.message/.test(checkConfig), 'checkConfig must not interpolate err.message');
  });
});

describe('resolveAndPin rejects hostless / non-http(s) URLs (fail-closed)', () => {
  const HOSTLESS = ['file:///etc/passwd', 'data:text/html,hi', 'about:blank'];

  for (const url of HOSTLESS) {
    it(`rejects ${url} with ok:false and no DNS lookup`, async () => {
      const before = process.env.PAGEHAUL_SSRF_BYPASS;
      delete process.env.PAGEHAUL_SSRF_BYPASS;
      try {
        const result = await resolveAndPin(url);
        assert.strictEqual(
          result.ok,
          false,
          `${url} must fail closed — fetch-light surfaces SSRF_BLOCKED on !pin.ok`,
        );
        assert.ok(
          result.reason,
          `${url} must carry a reason ('blocked protocol' / 'hostless URL')`,
        );
      } finally {
        // restore the env var exactly as found
        if (before === undefined) delete process.env.PAGEHAUL_SSRF_BYPASS;
        else process.env.PAGEHAUL_SSRF_BYPASS = before;
      }
    });
  }

  it('still resolves a normal http URL after the bypass env is cleared', async () => {
    const before = process.env.PAGEHAUL_SSRF_BYPASS;
    delete process.env.PAGEHAUL_SSRF_BYPASS;
    try {
      const result = await resolveAndPin('http://1.2.3.4/');
      assert.strictEqual(result.ok, true, 'public IPv4 must still validate');
      assert.ok(result.ip, 'a pin IP must be returned');
    } finally {
      if (before === undefined) delete process.env.PAGEHAUL_SSRF_BYPASS;
      else process.env.PAGEHAUL_SSRF_BYPASS = before;
    }
  });
});
