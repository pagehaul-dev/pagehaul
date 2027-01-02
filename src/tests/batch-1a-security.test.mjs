// SPDX-License-Identifier: MIT
// Batch 1A security regression pins: logger non-string/Error serialization
// (redactAllUrls Error branch + cycle handling), fetchRaw proxy validation
// ordering (unsafe proxy rejected before any network I/O), DoH malformed-body
// fail-closed, SSRF non-string/zone/malformed-IPv6 fail-closed, serve-helpers
// authorization-header + loopback-tenant hardening, and /metrics JSON inflight
// shape (no dedupKey, redacted url, tenant filter).

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createLogger, sanitizeForLog } from '../lib/logger.mjs';
import { fetchRaw } from '../lib/fetch.mjs';
import { resolveViaDoH } from '../lib/doh.mjs';
import { isBlocked } from '../lib/ssrf.mjs';
import { checkAuth, resolveTenantId, _setAuthRequired } from '../lib/serve-helpers.mjs';
import { handleMetrics, trackInflight, untrackInflight } from '../lib/serve-handler-helpers.mjs';

function captureJsonl(fn) {
  let record;
  const orig = console.error;
  console.error = (line) => {
    record = JSON.parse(line);
  };
  try {
    fn();
  } finally {
    console.error = orig;
  }
  return record;
}

describe('BATCH-1A: logger Error/cycle serialization', () => {
  it('sanitizeForLog redacts URLs and strips ANSI in non-string Error input', () => {
    const err = new Error('\u001b[31mred\u001b[39m https://user:pass@evil.test/x?token=abc');
    const out = sanitizeForLog(err);
    assert.ok(!out.includes('user:pass@evil.test'), 'credentials redacted');
    assert.ok(!out.includes('token=abc'), 'query token redacted');
    assert.ok(!out.includes('\u001b'), 'ANSI stripped');
    assert.ok(out.includes('red'), 'message text preserved');
  });

  it('serializes Error extras with redacted message/cause/custom fields', () => {
    const log = createLogger({ format: 'jsonl', module: 'test' });
    const err = new Error('main https://evil.test/m?token=secret1', {
      cause: new Error('cause https://evil.test/c?token=secret2'),
    });
    err.custom = { url: 'https://evil.test/custom?token=secret3' };
    const rec = captureJsonl(() => log('msg', { err }));
    const attrs = rec.attributes;
    assert.equal(attrs.err.name, 'Error');
    assert.ok(!attrs.err.message.includes('token=secret1'), 'message redacted');
    assert.ok(!attrs.err.cause.message.includes('token=secret2'), 'cause redacted');
    assert.ok(!attrs.err.custom.url.includes('token=secret3'), 'custom field redacted');
  });

  it('marks circular refs [Circular] but serializes shared DAG refs twice', () => {
    const log = createLogger({ format: 'jsonl', module: 'test' });
    const circular = { a: 1 };
    circular.self = circular;
    const shared = { url: 'https://evil.test/shared?token=shared' };
    const dag = { left: shared, right: shared };
    const rec = captureJsonl(() => log('msg', { circular, dag }));
    const attrs = rec.attributes;
    assert.equal(attrs.circular.self, '[Circular]');
    assert.deepEqual(attrs.dag.left, attrs.dag.right, 'shared ref not misreported circular');
    assert.ok(!attrs.dag.left.url.includes('token=shared'), 'dag URL redacted');
  });
});

describe('BATCH-1A: fetchRaw proxy validation ordering', () => {
  it('rejects an unsafe loopback proxy before any network I/O (public IP target)', async () => {
    // Target is a public IP literal (passes validateUrl); the loopback proxy is
    // blocked by assertProxyUrlSafe — so SSRF_BLOCKED here is provably the proxy
    // assert, not the target check.
    await assert.rejects(
      () => fetchRaw('http://1.1.1.1/', { proxy: 'http://127.0.0.1:9' }),
      (err) => err.code === 'SSRF_BLOCKED',
    );
  });
});

// ─── DoH malformed-body fail-closed (guards from 0870dcc follow-up) ────────

async function dohResultWith(payload) {
  const orig = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => payload });
  try {
    return await resolveViaDoH('example.test', 'cloudflare');
  } finally {
    globalThis.fetch = orig;
  }
}

describe('BATCH-1A: DoH malformed bodies fail closed', () => {
  it('returns null (no addresses) for null / non-array / malformed Answer entries', async () => {
    const payloads = [
      null, // parsed JSON is null — the `typeof data !== 'object'` guard (:69)
      // Status:0 on the three Answer payloads so doh.mjs:84 passes and the
      // Answer guards below are actually reached; without it the Status check
      // returns null first and these cases would pass without exercising them.
      { Status: 0, Answer: {} }, // non-array Answer — the Array.isArray guard (:88)
      { Status: 0, Answer: [null] }, // Status:0; null entry — per-item guard (:95)
      { Status: 0, Answer: [{ type: 1, data: null }] }, // Status:0; non-string data — per-item guard (:95)
    ];
    for (const payload of payloads) {
      assert.equal(
        await dohResultWith(payload),
        null,
        `payload=${JSON.stringify(payload)} must yield no addresses`,
      );
    }
  });

  it('still resolves valid A/AAAA answers (guards are selective, not over-blocking)', async () => {
    const payload = {
      Status: 0,
      Answer: [
        { type: 1, data: '93.184.216.34' },
        { type: 28, data: '2606:2800:220:1:248:1893:25c8:1946' },
      ],
    };
    assert.deepEqual(await dohResultWith(payload), [
      '93.184.216.34',
      '2606:2800:220:1:248:1893:25c8:1946',
    ]);
  });
});

// ─── SSRF fail-closed guards ───────────────────────────────────────────────

describe('BATCH-1A: SSRF malformed input fails closed', () => {
  it('blocks zone-suffixed IPv4, non-string IPv6, and malformed leading-colon IPv6', () => {
    assert.equal(isBlocked('127.0.0.1%eth0', 4), true, 'IPv4 zone ID stripped, still blocked');
    assert.equal(isBlocked(null, 6), true, 'non-string IPv6 fails closed');
    assert.equal(isBlocked(':1:2:3:4:5:6:7', 6), true, 'leading single-colon IPv6 fails closed');
  });
});

// ─── serve-helpers authorization header + loopback tenant ───────────────────

describe('BATCH-1A: serve-helpers authorization header + loopback tenant', () => {
  const origKey = process.env.PAGEHAUL_API_KEY;
  afterEach(() => {
    _setAuthRequired(false);
    if (origKey) process.env.PAGEHAUL_API_KEY = origKey;
    else delete process.env.PAGEHAUL_API_KEY;
  });

  it('array authorization header fails closed without throwing; string still works', () => {
    _setAuthRequired(true);
    process.env.PAGEHAUL_API_KEY = 'test-key-123';
    try {
      const arrReq = {
        headers: { authorization: ['Bearer test-key-123'] },
        socket: { remoteAddress: '10.1.2.3' },
      };
      assert.equal(checkAuth(arrReq), false, 'array header → not authenticated (no throw)');
      const okReq = {
        headers: { authorization: 'Bearer test-key-123' },
        socket: { remoteAddress: '10.1.2.3' },
      };
      assert.equal(checkAuth(okReq), true, 'string Bearer still authenticated');
      assert.equal(
        checkAuth({
          headers: { authorization: 'Bearer wrong' },
          socket: { remoteAddress: '10.1.2.3' },
        }),
        false,
        'wrong token rejected',
      );
    } finally {
      _setAuthRequired(false);
    }
  });

  it("resolveTenantId falls back to IP on array header and maps '::FFFF:127.0.0.1' to default", () => {
    const arrReq = {
      headers: { authorization: ['Bearer x'] },
      socket: { remoteAddress: '10.1.2.3' },
    };
    assert.equal(resolveTenantId(arrReq), 'ip-10.1.2.3', 'array header → IP tenant, no throw');
    assert.equal(
      resolveTenantId({ headers: {}, socket: { remoteAddress: '::FFFF:127.0.0.1' } }),
      'default',
      'uppercase ::ffff: loopback → default',
    );
    assert.equal(
      resolveTenantId({ headers: {}, socket: { remoteAddress: '127.0.0.1' } }),
      'default',
    );
    assert.equal(resolveTenantId({ headers: {}, socket: { remoteAddress: '::1' } }), 'default');
  });
});

// ─── /metrics JSON inflight shape ──────────────────────────────────────────

describe('BATCH-1A: /metrics JSON inflight shape', () => {
  it('omits dedupKey, redacts url, and filters by tenant', async () => {
    const mine = 'ip-10.0.0.5';
    const other = 'ip-10.0.0.9';
    trackInflight('k1', {
      tenantId: mine,
      traceId: 't1',
      spanId: 's1',
      url: 'https://evil.test/leak?token=SECRET1',
      tier: 'light',
      format: 'markdown',
      startedAt: Date.now(),
    });
    trackInflight('k2', {
      tenantId: other,
      traceId: 't2',
      spanId: 's2',
      url: 'https://evil.test/other?token=SECRET2',
      tier: 'light',
      format: 'markdown',
      startedAt: Date.now(),
    });
    try {
      const req = {
        url: '/metrics?format=json',
        baseUrl: 'http://127.0.0.1:7717',
        headers: {},
        socket: { remoteAddress: '10.0.0.5' },
      };
      let body = '';
      const res = {
        writeHead: () => {},
        end: (b) => {
          body = b;
        },
      };
      await handleMetrics(req, res);
      const json = JSON.parse(body);
      assert.equal(json.inflight.length, 1, 'only caller tenant in-flight shown');
      const entry = json.inflight[0];
      assert.ok(!('dedupKey' in entry), 'dedupKey omitted');
      assert.ok(!entry.url.includes('SECRET1'), 'url redacted (no credential query)');
      assert.ok(entry.url.includes('evil.test'), 'host preserved');
      assert.ok(!JSON.stringify(json).includes('SECRET2'), 'other-tenant url not leaked');
    } finally {
      untrackInflight('k1');
      untrackInflight('k2');
    }
  });
});
