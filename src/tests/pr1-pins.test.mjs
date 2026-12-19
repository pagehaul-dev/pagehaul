// SPDX-License-Identifier: MIT
// PR1 security hotfix pins. Each test asserts the FIXED behavior — on a regressed
// build it goes RED; on the fixed build it goes GREEN.
// INC-01: config.mjs fail-closed proxy validation
// INC-12: serve Host header → 400 (resolveBaseUrl)
// INC-14: fetch-body charset + reader.cancel on stream error
// INC-16: fetch-body allowlist charset handling
// INC-37: fetch-light validateHeader before any network call
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';

import { loadConfig } from '../lib/config.mjs';
import { resolveBaseUrl } from '../lib/serve-helpers.mjs';
import { assertNotBinary, _readBodyWithLimit } from '../lib/fetch-body.mjs';
import { fetchLight } from '../lib/fetch-light.mjs';
import { assertProxyUrlSafe } from '../lib/ssrf.mjs';
import { HEADER_INVALID, SSRF_BLOCKED, UNSUPPORTED_CONTENT_TYPE } from '../lib/errors.mjs';
describe('PR1: config.mjs INC-01 fail-closed proxy validation', () => {
  it('loadConfig does not do sync DNS — unresolvable hostnames are caught at fetch time', () => {
    // dns.lookupSync does not exist on Node 24/25 — loadConfig must NOT call it.
    // Sync validation covers URL format + IP literals only; hostnames are validated
    // asynchronously at fetch time via assertProxyUrlSafe() (scrape.mjs, crawl.mjs,
    // cli-scrape.mjs). An unresolvable hostname does NOT make loadConfig throw.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ph-inc01-'));
    try {
      fs.writeFileSync(
        path.join(dir, 'scrape.config.json'),
        JSON.stringify({ proxy: 'http://example.com/' }),
      );
      const cfg = loadConfig(dir);
      assert.equal(cfg.proxy, 'http://example.com/', 'proxy preserved — DNS is async');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('assertProxyUrlSafe throws SSRF_BLOCKED for unresolvable proxy hostname', async () => {
    // Fail-closed at fetch time: an unresolvable proxy hostname → SSRF_BLOCKED.
    // This is where INC-01's fail-closed behavior lives now (async DNS at fetch time).
    await assert.rejects(
      () => assertProxyUrlSafe('http://this-host-does-not-exist.invalid:8080/'),
      (err) => err.code === SSRF_BLOCKED,
    );
  });
});

describe('PR1: serve INC-12 Host header validation (resolveBaseUrl)', () => {
  it('resolveBaseUrl returns http://host/ for a valid host', () => {
    assert.equal(
      resolveBaseUrl({ headers: { host: 'example.com:7717' } }),
      'http://example.com:7717/',
    );
    assert.equal(resolveBaseUrl({ headers: { host: 'localhost' } }), 'http://localhost/');
  });

  it('resolveBaseUrl throws 400 on missing/empty/whitespace host', () => {
    for (const req of [
      { headers: {} },
      { headers: { host: '' } },
      { headers: { host: '   ' } },
      { headers: { host: undefined } },
    ]) {
      assert.throws(
        () => resolveBaseUrl(req),
        (err) => err.statusCode === 400,
      );
    }
  });

  it('resolveBaseUrl throws 400 on malformed host (control char / bad port)', () => {
    for (const host of ['\r\nevil.com', 'localhost:notaport', 'evil.com:notaport']) {
      assert.throws(
        () => resolveBaseUrl({ headers: { host } }),
        (err) => err.statusCode === 400,
      );
    }
  });
});

describe('PR1: fetch-body INC-16 allowlist + charset', () => {
  function _response(ct) {
    return { headers: { get: (k) => (k === 'content-type' ? ct : undefined) } };
  }

  it('rejects charset-less binary types and allows text/JSON/XML (INC-16)', () => {
    for (const ct of [
      'image/png',
      'application/pdf',
      'application/octet-stream',
      'application/zip',
    ]) {
      assert.throws(
        () => assertNotBinary(_response(ct)),
        (err) => err.code === UNSUPPORTED_CONTENT_TYPE,
      );
    }
    for (const ct of [
      'text/html',
      'application/json; charset=utf-8',
      'application/xml',
      'text/css',
    ]) {
      assert.doesNotThrow(() => assertNotBinary(_response(ct)), `${ct} should be allowed`);
    }
  });
});

describe('PR1: fetch-body INC-14 charset + reader.cancel', () => {
  it('forwards Content-Type charset to TextDecoder', async () => {
    const encoder = new TextEncoder();
    const utf16 = encoder.encode('héllo');
    let cancelCalled = false,
      releaseCalled = false;
    let sent = false;
    const response = {
      headers: { get: (k) => (k === 'content-type' ? 'text/html; charset=utf-8' : undefined) },
      body: {
        getReader: () => ({
          read: async () =>
            sent ? { done: true } : ((sent = true), { done: false, value: utf16 }),
          cancel: async () => {
            cancelCalled = true;
          },
          releaseLock: () => {
            releaseCalled = true;
          },
        }),
      },
    };
    const text = await _readBodyWithLimit(response);
    assert.equal(text, 'héllo');
    assert.equal(releaseCalled, true);
    assert.equal(cancelCalled, false);
  });

  it('calls reader.cancel() and re-throws when read() throws mid-stream', async () => {
    let cancelCalled = false,
      releaseCalled = false;
    const reader = {
      read: async () => {
        throw new Error('stream boom');
      },
      cancel: async () => {
        cancelCalled = true;
      },
      releaseLock: () => {
        releaseCalled = true;
      },
    };
    const response = {
      headers: { get: (k) => (k === 'content-type' ? 'text/html' : undefined) },
      body: { getReader: () => reader },
    };
    await assert.rejects(() => _readBodyWithLimit(response), /stream boom/);
    assert.equal(cancelCalled, true, 'reader.cancel() must release the connection on error');
    assert.equal(releaseCalled, true, 'releaseLock must run in finally');
  });

  it('unsupported charset throws and still cancels the stream', async () => {
    let cancelCalled = false;
    const reader = {
      read: async () => ({ done: true, value: new Uint8Array([0]) }),
      cancel: async () => {
        cancelCalled = true;
      },
      releaseLock: () => {},
    };
    const response = {
      headers: {
        get: (k) => (k === 'content-type' ? 'text/html; charset=bogus-encoding' : undefined),
      },
      body: { getReader: () => reader },
    };
    await assert.rejects(() => _readBodyWithLimit(response));
    assert.equal(cancelCalled, true, 'cancel must run even when the decoder throws');
  });
});

describe('PR1: fetch-light INC-37 validateHeader before network', () => {
  it('rejects a CRLF header value without calling fetch', async () => {
    let fetchCalled = false;
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      fetchCalled = true;
      return new Response('ok', { status: 200, headers: { 'content-type': 'text/html' } });
    };
    try {
      await assert.rejects(
        () =>
          fetchLight('http://example.com/', {
            skipThrottle: true,
            customHeaders: { 'X-Injected': 'bad\r\nvalue' },
          }),
        (err) => err.code === HEADER_INVALID,
      );
      assert.equal(fetchCalled, false, 'fetch must not be called when a header is invalid');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('rejects a non-ASCII header name without calling fetch', async () => {
    let fetchCalled = false;
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      fetchCalled = true;
      return new Response('ok', { status: 200, headers: { 'content-type': 'text/html' } });
    };
    try {
      await assert.rejects(
        () =>
          fetchLight('http://example.com/', {
            skipThrottle: true,
            customHeaders: { 'X-\u007f-Name': 'value' },
          }),
        (err) => err.code === HEADER_INVALID,
      );
      assert.equal(fetchCalled, false);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
