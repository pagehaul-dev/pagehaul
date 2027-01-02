// SPDX-License-Identifier: MIT
// Batch 1A security regression pins: logger non-string/Error serialization
// (redactAllUrls Error branch + cycle handling) and fetchRaw proxy validation
// ordering (unsafe proxy rejected before any network I/O).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createLogger, sanitizeForLog } from '../lib/logger.mjs';
import { fetchRaw } from '../lib/fetch.mjs';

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
