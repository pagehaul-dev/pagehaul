// SPDX-License-Identifier: MIT
// Tests that AbortError/TimeoutError from fetch is wrapped as PagehaulError(TIMEOUT_ERROR).
// AbortSignal.timeout() in Node produces a DOMException with name="TimeoutError" (code=23),
// not a standard AbortError. Tests cover both real shapes.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(__dirname, '..');

describe('fetchLight — AbortError/TimeoutError → TIMEOUT_ERROR wrapping', () => {
  it('wraps TimeoutError (real AbortSignal.timeout shape) as PagehaulError', async () => {
    const script = `
const _realFetch = globalThis.fetch;
globalThis.fetch = async () => {
  const err = new DOMException('The operation timed out', 'TimeoutError');
  throw err;
};

const { fetchLight } = await import('./lib/fetch.mjs');
try {
  await fetchLight('https://httpbin.org/delay/999', { timeout: 1 });
  process.stderr.write('NO_THROW\\n');
  process.exit(1);
} catch (err) {
  if (err.code === 'TIMEOUT_ERROR' && err.name === 'PagehaulError') {
    process.stdout.write('OK:' + err.fullMessage);
  } else {
    process.stderr.write('WRONG_ERROR:' + err.code + ':' + err.name + ':' + err.message + '\\n');
    process.exit(1);
  }
} finally {
  globalThis.fetch = _realFetch;
}
`;
    const result = execFileSync('node', ['--input-type=module', '-e', script], {
      cwd: srcDir,
      env: { ...process.env, PAGEHAUL_SSRF_BYPASS: '1' },
      timeout: 15000,
    });
    const output = result.toString();
    assert.ok(output.startsWith('OK:'), `expected OK: output, got: ${output}`);
    assert.ok(
      output.includes('TIMEOUT_ERROR'),
      `expected TIMEOUT_ERROR in message, got: ${output}`,
    );
    assert.ok(output.includes('timed out'), `expected "timed out" in message, got: ${output}`);
  });

  it('wraps legacy AbortError name as PagehaulError', async () => {
    const script = `
const _realFetch = globalThis.fetch;
globalThis.fetch = async () => {
  const err = new Error('The operation was aborted');
  err.name = 'AbortError';
  throw err;
};

const { fetchLight } = await import('./lib/fetch.mjs');
try {
  await fetchLight('https://httpbin.org/delay/999', { timeout: 1 });
  process.stderr.write('NO_THROW\\n');
  process.exit(1);
} catch (err) {
  if (err.code === 'TIMEOUT_ERROR' && err.name === 'PagehaulError') {
    process.stdout.write('OK');
  } else {
    process.stderr.write('WRONG_ERROR:' + err.code + ':' + err.name + '\\n');
    process.exit(1);
  }
} finally {
  globalThis.fetch = _realFetch;
}
`;
    const result = execFileSync('node', ['--input-type=module', '-e', script], {
      cwd: srcDir,
      env: { ...process.env, PAGEHAUL_SSRF_BYPASS: '1' },
      timeout: 15000,
    });
    assert.ok(result.toString().startsWith('OK'), `expected OK output, got: ${result.toString()}`);
  });

  it('wraps ABORT_ERR code (undici variant) as PagehaulError', async () => {
    const script = `
const _realFetch = globalThis.fetch;
globalThis.fetch = async () => {
  const err = new Error('fetch aborted');
  err.code = 'ABORT_ERR';
  throw err;
};

const { fetchLight } = await import('./lib/fetch.mjs');
try {
  await fetchLight('https://httpbin.org/delay/999', { timeout: 1 });
  process.stderr.write('NO_THROW\\n');
  process.exit(1);
} catch (err) {
  if (err.code === 'TIMEOUT_ERROR' && err.name === 'PagehaulError') {
    process.stdout.write('OK');
  } else {
    process.stderr.write('WRONG_ERROR:' + err.code + ':' + err.name + '\\n');
    process.exit(1);
  }
} finally {
  globalThis.fetch = _realFetch;
}
`;
    const result = execFileSync('node', ['--input-type=module', '-e', script], {
      cwd: srcDir,
      env: { ...process.env, PAGEHAUL_SSRF_BYPASS: '1' },
      timeout: 15000,
    });
    assert.ok(result.toString().startsWith('OK'), `expected OK output, got: ${result.toString()}`);
  });

  it('non-AbortError is NOT wrapped — rethrown as-is', async () => {
    const script = `
const _realFetch = globalThis.fetch;
globalThis.fetch = async () => {
  throw new Error('network down');
};

const { fetchLight } = await import('./lib/fetch.mjs');
try {
  await fetchLight('https://httpbin.org/get', { timeout: 5000 });
  process.stderr.write('NO_THROW\\n');
  process.exit(1);
} catch (err) {
  if (err.code === 'TIMEOUT_ERROR') {
    process.stderr.write('WRONGLY_WRAPPED\\n');
    process.exit(1);
  }
  process.stdout.write('OK:' + err.message);
} finally {
  globalThis.fetch = _realFetch;
}
`;
    const result = execFileSync('node', ['--input-type=module', '-e', script], {
      cwd: srcDir,
      env: { ...process.env, PAGEHAUL_SSRF_BYPASS: '1' },
      timeout: 15000,
    });
    const output = result.toString();
    assert.ok(output.startsWith('OK:'), `expected OK: output, got: ${output}`);
    assert.ok(output.includes('network down'), `expected original error message, got: ${output}`);
  });
});
