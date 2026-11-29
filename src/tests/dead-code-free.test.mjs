// SPDX-License-Identifier: MIT
// ─── Dead-Code-Free Pin (Task 13) ─────────────────────────────────────────────
// Asserts the code deleted in Task 13 stays deleted:
//   - observability.mjs: dead if/else (context.output === 'file' branch) and
//     export function emitTraceEvent (zero production callers)
//   - tier-walk.mjs: dead PARAGRAPH_MIN_CHARS_REGEX = 29 duplicate of
//     constants.mjs:86 / outcome-gate.mjs:27
//   - quality.mjs: unused exports PAYWALL_PATTERNS / INFINITE_SCROLL_PATTERNS /
//     WEB_COMPONENT_PATTERNS removed from the export block (defs remain internal)
//   - outcome-gate.mjs: unused params renamed _payload / _output
//   - fetch-ultralight.mjs: dynamic import() of fetch-transport.mjs removed —
//     _normalizeTransportError / _wrapTransportError hoisted to the existing
//     static import at line 9
//
// Mutation protocol: plant each regression below (one at a time), run
//   node --test src/tests/dead-code-free.test.mjs
// and confirm RED, then revert. A passing suite after re-plant means the pin is
// not actually watching that regression — extend the test.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const LIB = join(__dirname, '..', 'lib');

async function read(file) {
  return readFile(join(LIB, file), 'utf8');
}

describe('dead-code-free pin (Task 13)', () => {
  it('observability.mjs: dead if/else (context.output === file branch) is gone', async () => {
    const src = await read('observability.mjs');
    assert.ok(
      !src.includes("if (context.output === 'file' && context.filePath)"),
      'dead if/else in createTelemetryLogger must not return',
    );
  });

  it('observability.mjs: export function emitTraceEvent is gone', async () => {
    const src = await read('observability.mjs');
    assert.ok(
      !src.includes('export function emitTraceEvent'),
      'emitTraceEvent must not be exported',
    );
    assert.ok(!src.includes('function emitTraceEvent'), 'emitTraceEvent must not exist');
  });

  it('tier-walk.mjs: dead PARAGRAPH_MIN_CHARS_REGEX = 29 duplicate is gone', async () => {
    const src = await read('tier-walk.mjs');
    assert.ok(
      !src.includes('PARAGRAPH_MIN_CHARS_REGEX'),
      'tier-walk.mjs must not redeclare PARAGRAPH_MIN_CHARS_REGEX',
    );
  });

  it('quality.mjs: unused exports removed from export block', async () => {
    const src = await read('quality.mjs');
    assert.ok(!src.includes('PAYWALL_PATTERNS,'), 'PAYWALL_PATTERNS must not be exported');
    assert.ok(
      !src.includes('INFINITE_SCROLL_PATTERNS,'),
      'INFINITE_SCROLL_PATTERNS must not be exported',
    );
    assert.ok(
      !src.includes('WEB_COMPONENT_PATTERNS,'),
      'WEB_COMPONENT_PATTERNS must not be exported',
    );
    // internal definitions still intact — this test only removes exports, not code
    assert.ok(
      src.includes('const PAYWALL_PATTERNS = {'),
      'PAYWALL_PATTERNS definition must remain',
    );
    assert.ok(
      src.includes('const INFINITE_SCROLL_PATTERNS = ['),
      'INFINITE_SCROLL_PATTERNS definition must remain',
    );
    assert.ok(
      src.includes('const WEB_COMPONENT_PATTERNS = ['),
      'WEB_COMPONENT_PATTERNS definition must remain',
    );
  });

  it('outcome-gate.mjs: unused params renamed _payload / _output', async () => {
    const src = await read('outcome-gate.mjs');
    assert.ok(
      src.includes('function _checkSmallValidHttpGate(output, opts, _payload)'),
      '_checkSmallValidHttpGate payload param must be _payload',
    );
    assert.ok(
      src.includes('function _checkBrowserTooShort(_output, resolvedTier, selector, payload)'),
      '_checkBrowserTooShort output param must be _output',
    );
  });

  it('fetch-ultralight.mjs: no dynamic import() of fetch-transport.mjs', async () => {
    const src = await read('fetch-ultralight.mjs');
    assert.ok(
      !src.includes("await import('./fetch-transport.mjs')"),
      'dynamic import of fetch-transport.mjs must be hoisted to the static import',
    );
    assert.ok(
      src.includes("from './fetch-transport.mjs';") &&
        src.includes('_withProxyFallback') &&
        src.includes('_normalizeTransportError') &&
        src.includes('_wrapTransportError'),
      'static import must carry _normalizeTransportError and _wrapTransportError',
    );
  });
});
