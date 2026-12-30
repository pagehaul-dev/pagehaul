// SPDX-License-Identifier: MIT
// ─── _runTransport pins — header threading + body cap ─────────────────────────
// _runTransport is a named export of fetch.mjs and takes an in-memory oneHopFn,
// so no network / mock.module is needed. Pins:
//   * initialHeaders are threaded into followRedirects so cross-origin hops strip
//     Authorization/Cookie/Proxy-Authorization/Host and https→http drops Referer.
//   * _maxBytes(options) is forwarded to _readBodyWithLimit — MAX_HTTP_BODY_SIZE
//     (10MB) default for HTTP tiers, never MAX_BODY_SIZE (50MB).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { _runTransport } from '../lib/fetch.mjs';
import { MAX_BODY_EXCEEDED } from '../lib/errors.mjs';

function makeResponse(status, location = undefined) {
  const headers = new Map();
  if (location !== undefined) headers.set('location', location);
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: {
      get: (k) => headers.get(k),
      *entries() {
        yield* headers.entries();
      },
    },
    body: { cancel: async () => {}, getReader: undefined },
    text: async () => '',
    url: location ?? 'https://example.com/final',
  };
}

function oversizedBodyResponse(body) {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(body);
  return {
    status: 200,
    ok: true,
    headers: {
      get: (k) => (k === 'content-length' ? String(bytes.length) : null),
      *entries() {
        // no content-length → forces streaming read path in _readBodyWithLimit
        yield* [];
      },
    },
    body: {
      getReader: () => {
        let done = false;
        return {
          read: async () =>
            done
              ? { done: true, value: undefined }
              : ((done = true), { done: false, value: bytes }),
          cancel: async () => {},
          releaseLock: () => {},
        };
      },
    },
    url: 'https://example.com/final',
  };
}

describe('_runTransport: initialHeaders threading', () => {
  it('strips credentials on a cross-origin redirect hop', async () => {
    const captured = [];
    const oneHopFn = async (_u, hopHeaders) => {
      captured.push({ ...hopHeaders });
      if (captured.length === 1) return makeResponse(302, 'https://example.org/next');
      return makeResponse(200);
    };
    const res = await _runTransport(
      'https://example.com/start',
      {
        headers: {
          Authorization: 'Bearer tok',
          Cookie: 'a=1',
          'Proxy-Authorization': 'Basic x',
          Host: 'example.com',
          Referer: 'https://example.com/start',
          'X-Custom': 'v',
        },
      },
      oneHopFn,
    );
    assert.equal(res.status, 200);
    assert.equal(captured.length, 2, 'one redirect hop then final');
    assert.equal(captured[0].Authorization, 'Bearer tok');
    assert.equal(captured[0].Cookie, 'a=1');
    assert.equal(captured[1].Authorization, undefined);
    assert.equal(captured[1].Cookie, undefined);
    assert.equal(captured[1]['Proxy-Authorization'], undefined);
    assert.equal(captured[1].Host, undefined);
    assert.equal(captured[1].Referer, undefined);
    assert.equal(captured[1]['X-Custom'], 'v');
  });

  it('keeps credentials on a same-origin redirect hop', async () => {
    const captured = [];
    const oneHopFn = async (_u, hopHeaders) => {
      captured.push({ ...hopHeaders });
      if (captured.length === 1) return makeResponse(302, 'https://example.com/next');
      return makeResponse(200);
    };
    const res = await _runTransport(
      'https://example.com/start',
      { headers: { Authorization: 'Bearer tok', Cookie: 'a=1' } },
      oneHopFn,
    );
    assert.equal(res.status, 200);
    assert.equal(captured[1].Authorization, 'Bearer tok');
    assert.equal(captured[1].Cookie, 'a=1');
  });
});

describe('_runTransport: body size cap', () => {
  it('default limit is MAX_HTTP_BODY_SIZE (10MB), not MAX_BODY_SIZE (50MB)', async () => {
    // 11MB body with default options → MAX_BODY_EXCEEDED because the default cap
    // is MAX_HTTP_BODY_SIZE (10MB). If MAX_BODY_SIZE (50MB) were used this would
    // succeed instead.
    const body = 'x'.repeat(11 * 1024 * 1024);
    await assert.rejects(
      () => _runTransport('https://example.com/', {}, () => oversizedBodyResponse(body)),
      (err) => err.code === MAX_BODY_EXCEEDED,
      'expected MAX_BODY_EXCEEDED under MAX_HTTP_BODY_SIZE default cap',
    );
  });

  it('options.maxBytes overrides the default cap', async () => {
    const body = 'x'.repeat(200);
    await assert.rejects(
      () =>
        _runTransport('https://example.com/', { maxBytes: 10 }, () => oversizedBodyResponse(body)),
      (err) => err.code === MAX_BODY_EXCEEDED,
      'expected MAX_BODY_EXCEEDED when options.maxBytes is enforced',
    );
  });

  it('body within limit returns and reads fully', async () => {
    const res = await _runTransport('https://example.com/', {}, () =>
      oversizedBodyResponse('hello'),
    );
    assert.equal(res.body, 'hello');
  });
});
