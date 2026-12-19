// SPDX-License-Identifier: MIT
// ─── The deep health probe must not inherit the shallow probe's exemption ────
// Regression: serve.mjs dispatches `/health` at :84 and calls `checkAuth` at :86,
// so the shallow probe is deliberately UNAUTHENTICATED — load balancers depend on
// that. But handleHealth routed `/health?deep=true` into handleHealthDeep from
// inside that same unauthenticated branch, so the deep probe reported live DNS
// state and memory headroom to anyone who asked.
//
// Fixed by gating ONLY the deep branch on checkAuth. Two things must stay true at
// once, so both are pinned: the deep probe is closed, and the shallow probe is
// still open. A pin that only asserted "401" would pass on a fix that closed both.
//
// Scope note: checkAuth returns true when auth is not required (default loopback
// install, no PAGEHAUL_API_KEY). That is correct — forcing a key on a default
// install would break every one of them — and is pinned explicitly, because a
// future "be stricter" edit could plausibly break it.
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { handleHealth } from '../lib/serve-handlers.mjs';
import { _setAuthRequired } from '../lib/serve-helpers.mjs';

const KEY = 'test-secret-key';

/** Minimal request: only `url`, `headers` and `headers.host` are read. */
function fakeReq(url, token) {
  return {
    method: 'GET',
    url,
    baseUrl: 'http://localhost:7717/',
    headers: { host: 'localhost:7717', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  };
}

/** Response double capturing status code and body. */
function fakeRes() {
  const out = { status: null, body: null, headers: null, setHeaders: {} };
  return {
    out,
    // setHeader is required by addCors, which handleHealthDeep calls once it is
    // actually reached. Without it every "the guard OPENS" case dies on a
    // TypeError that says nothing about auth.
    setHeader(name, value) {
      out.setHeaders[name] = value;
    },
    writeHead(status, headers) {
      out.status = status;
      out.headers = headers;
    },
    end(body) {
      out.body = body;
    },
  };
}

/**
 * Drive handleHealth and return the captured response.
 * @returns {Promise<{status: number|null, body: any}>}
 */
async function call(url, token) {
  const res = fakeRes();
  await handleHealth(fakeReq(url, token), res);
  let parsed;
  try {
    parsed = res.out.body ? JSON.parse(res.out.body) : null;
  } catch {
    parsed = res.out.body;
  }
  return { status: res.out.status, body: parsed, raw: res.out.body };
}

describe('T11 — deep health probe requires auth, shallow probe does not', () => {
  const origKey = process.env.PAGEHAUL_API_KEY;

  afterEach(() => {
    _setAuthRequired(false);
    if (origKey) process.env.PAGEHAUL_API_KEY = origKey;
    else delete process.env.PAGEHAUL_API_KEY;
  });

  it('401s /health?deep=true when auth is required and no key is presented', async () => {
    _setAuthRequired(true);
    process.env.PAGEHAUL_API_KEY = KEY;
    const r = await call('/health?deep=true');
    assert.equal(r.status, 401, 'deep probe served without auth');
  });

  it('the 401 leaks none of the deep probe payload', async () => {
    // why: a 401 that still echoes checks.dns / checks.memory is closed only in
    // status code. The leak this task closes is the CONTENT, so the content is pinned.
    _setAuthRequired(true);
    process.env.PAGEHAUL_API_KEY = KEY;
    const r = await call('/health?deep=true');
    const raw = String(r.raw ?? '');
    for (const leak of ['dns', 'memory', 'tiers', 'checks', 'example.com']) {
      assert.ok(!raw.includes(leak), `401 body leaked "${leak}": ${raw}`);
    }
  });

  // why loop: every credential shape that should be refused, in one family. One case
  // would pass even if only the "no header at all" path were checked.
  const REFUSED = [
    ['no Authorization header', undefined],
    ['wrong key', 'not-the-key'],
    ['empty bearer', ''],
    ['key with trailing space', `${KEY} `],
  ];
  for (const [label, token] of REFUSED) {
    it(`401s the deep probe with ${label}`, async () => {
      _setAuthRequired(true);
      process.env.PAGEHAUL_API_KEY = KEY;
      const r = await call('/health?deep=true', token);
      assert.equal(r.status, 401, `deep probe accepted ${label}`);
    });
  }

  it('serves the deep probe when the correct key IS presented', async () => {
    // why: a pin asserting only "401" is satisfied by a probe that is simply broken.
    // This asserts the guard opens for a legitimate caller — 200 when healthy,
    // 503 when the deep check itself reports unhealthy. Both are NOT 401.
    _setAuthRequired(true);
    process.env.PAGEHAUL_API_KEY = KEY;
    const r = await call('/health?deep=true', KEY);
    assert.notEqual(r.status, 401, 'valid key was rejected — the guard never opens');
    assert.ok([200, 503].includes(r.status), `unexpected status ${r.status}`);
  });

  it('leaves the SHALLOW probe public even when auth is required', async () => {
    // why: this is the scope boundary. serve.mjs:84 dispatches /health before the
    // checkAuth at :86 precisely so load balancers keep working. Closing it would
    // break every deployment that health-checks without credentials.
    _setAuthRequired(true);
    process.env.PAGEHAUL_API_KEY = KEY;
    const r = await call('/health');
    assert.equal(r.status, 200, 'shallow probe must stay public');
    assert.deepEqual(r.body, { ok: true });
  });

  it('serves BOTH probes on a default install with no API key', async () => {
    // why: checkAuth returns true when auth is not required. Requiring a key on a
    // default loopback install would break every out-of-the-box deployment, so the
    // "fail closed" here means fail closed WHEN AUTH IS IN PLAY, not always.
    _setAuthRequired(false);
    delete process.env.PAGEHAUL_API_KEY;
    const shallow = await call('/health');
    const deep = await call('/health?deep=true');
    assert.equal(shallow.status, 200);
    assert.notEqual(deep.status, 401, 'default install must still serve the deep probe');
  });

  it('only deep=true is gated — other query values are ignored', async () => {
    // why: the guard keys on the exact string 'true'. A near-miss like deep=1 must
    // not become an accidental bypass of the shallow path or a 401 on /health.
    _setAuthRequired(true);
    process.env.PAGEHAUL_API_KEY = KEY;
    for (const q of ['deep=false', 'deep=1', 'deep', 'deep=TRUE']) {
      const r = await call(`/health?${q}`);
      assert.equal(r.status, 200, `?${q} must not change the shallow probe`);
    }
  });
});
