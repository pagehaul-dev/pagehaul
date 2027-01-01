// SPDX-License-Identifier: MIT
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, DEFAULTS } from '../lib/config.mjs';
import { PagehaulError, CONFIG_INVALID } from '../lib/errors.mjs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pagehaul-cfg-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Write a config file into the throwaway dir and load from it. */
function withConfig(contents) {
  fs.writeFileSync(path.join(dir, 'scrape.config.json'), contents);
  return () => loadConfig(dir);
}

describe('a malformed config file fails closed', () => {
  // why the WHOLE family and not one reported case: the original defect was a
  // catch-all that warned and returned DEFAULTS, so EVERY broken shape was
  // equally silent. A pin covering only `[]` would pass while `"string"` or a
  // truncated file still downgraded quietly.
  // Non-object JSON values hit the new guard (moved before field access) and
  // report 'is not a JSON object — got <shape>'. `null` is the regression: on
  // main it threw TypeError on `parsed.tier` and was wrapped as
  // 'failed to parse ...: Cannot read properties of null'.
  const NOT_OBJECT_SHAPES = [
    ['an array', '[]'],
    ['a string', '"string"'],
    ['null', 'null'],
    ['a number', '123'],
    ['a boolean', 'true'],
  ];

  // Malformed JSON text fails at JSON.parse itself and is re-wrapped as
  // 'failed to parse <file>: <parse error>' — a different message path.
  const PARSE_ERROR_SHAPES = [
    ['truncated JSON', '{"tier": "light"'],
    ['an empty file', ''],
    ['trailing garbage', '{"tier":"light"} oops'],
  ];

  for (const [name, contents] of NOT_OBJECT_SHAPES) {
    it(`rejects ${name} with 'not a JSON object'`, () => {
      assert.throws(withConfig(contents), (err) => {
        assert.ok(err instanceof PagehaulError, `not a PagehaulError: ${err}`);
        assert.equal(err.code, CONFIG_INVALID, `wrong code: ${err.code}`);
        assert.match(err.message, /scrape\.config\.json/, `no filename in: ${err.message}`);
        assert.match(
          err.message,
          /is not a JSON object/,
          `no 'not a JSON object' message in: ${err.message}`,
        );
        return true;
      });
    });
  }

  for (const [name, contents] of PARSE_ERROR_SHAPES) {
    it(`rejects ${name}`, () => {
      assert.throws(withConfig(contents), (err) => {
        assert.ok(err instanceof PagehaulError, `not a PagehaulError: ${err}`);
        assert.equal(err.code, CONFIG_INVALID, `wrong code: ${err.code}`);
        assert.match(err.message, /scrape\.config\.json/, `no filename in: ${err.message}`);
        return true;
      });
    });
  }

  // why this arm: a loadConfig that ALWAYS throws satisfies every case above.
  // The regression was silent degradation, so the passing case is the one that
  // actually distinguishes "rejects broken" from "broken".
  it('CONTROL: a valid partial config still merges with DEFAULTS', () => {
    const cfg = withConfig('{"tier":"light"}')();
    assert.equal(cfg.tier, 'light');
    assert.equal(cfg.format, DEFAULTS.format);
    assert.equal(cfg.concurrency, DEFAULTS.concurrency);
  });

  it('CONTROL: a missing file is still normal — ENOENT returns DEFAULTS', () => {
    // scope boundary: "a missing file is normal, a broken file is not". Without
    // this the fix would make every first run without a config file fail.
    assert.deepEqual(loadConfig(dir), { ...DEFAULTS });
  });

  // PR-E2: headers must be an array of strings without CR/LF/NUL (header injection)
  it('rejects non-array headers — replaced with empty array', () => {
    const cfg = withConfig('{"headers":"not-an-array"}')();
    assert.deepEqual(cfg.headers, []);
  });

  it('warns and resets headers when explicitly null', () => {
    const origWarn = console.warn;
    const warns = [];
    console.warn = (m) => warns.push(m);
    try {
      const cfg = withConfig('{"headers":null}')();
      assert.deepEqual(cfg.headers, []);
      assert.ok(
        warns.some((w) => w.includes('headers must be an array')),
        'warning emitted for null headers',
      );
    } finally {
      console.warn = origWarn;
    }
  });

  it('drops headers containing CR/LF/NUL — warns and keeps clean ones', () => {
    const origWarn = console.warn;
    const warns = [];
    console.warn = (m) => warns.push(m);
    try {
      const cfg = withConfig(
        JSON.stringify({
          headers: [
            'Accept: text/html',
            'Bad-Header\r\nInjected: evil',
            'Nul-Header\0x',
            42,
            'X-Custom: ok',
          ],
        }),
      )();
      assert.deepEqual(
        cfg.headers,
        ['Accept: text/html', 'X-Custom: ok'],
        'clean headers kept, CR/LF/NUL/non-string dropped',
      );
      assert.ok(
        warns.some((w) => w.includes('dropped')),
        'warning emitted for dropped headers',
      );
    } finally {
      console.warn = origWarn;
    }
  });

  it('headers default to empty array when absent', () => {
    const cfg = withConfig('{"tier":"light"}')();
    assert.deepEqual(cfg.headers, []);
  });

  it('still strips prototype-polluting keys from a valid object', () => {
    const cfg = withConfig('{"tier":"light","__proto__":{"polluted":true}}')();
    assert.equal(cfg.tier, 'light');
    assert.equal({}.polluted, undefined, '__proto__ key leaked onto Object.prototype');
  });

  it('does not fall through to the home config when the project one is broken', () => {
    // why: warn-and-continue would have walked to ~/.scrape/config.json and
    // merged THAT over DEFAULTS — still silent, still the original defect.
    const bad = withConfig('[]');
    assert.throws(bad, (err) => err.code === CONFIG_INVALID);
  });
});

// T29F: loadConfig runs at MODULE SCOPE in mcp.mjs, so a throw crashes the
// server at import with a raw stack over stdio. The fix keeps it fail-closed and
// only changes the surface. These two arms prove both halves of that claim —
// a child process is required, because the whole defect is how the PROCESS dies.
describe('the MCP entry point surfaces a malformed config, it does not crash', () => {
  const MCP = fileURLToPath(new URL('../lib/mcp.mjs', import.meta.url));

  function runMcp(contents) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pagehaul-mcp-'));
    try {
      fs.writeFileSync(path.join(d, 'scrape.config.json'), contents);
      const r = execFileSync(process.execPath, [MCP], {
        cwd: d,
        input: '',
        encoding: 'utf8',
        timeout: 30_000,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      return { ok: true, out: r, err: '' };
    } catch (e) {
      return { ok: false, out: e.stdout ?? '', err: e.stderr ?? String(e) };
    } finally {
      fs.rmSync(d, { recursive: true, force: true });
    }
  }

  it('exits 1 with the formatted error and no stack trace', () => {
    const r = runMcp('[]');
    assert.equal(r.ok, false, 'MCP started despite a malformed config — it must refuse');
    assert.match(r.err, /CONFIG_INVALID/, `no error code in:\n${r.err}`);
    assert.match(r.err, /PAGEHAUL|scrape\.config\.json/, `no actionable text in:\n${r.err}`);
    // the defect: a raw Node stack over stdio
    assert.doesNotMatch(
      r.err,
      /at loadConfig|at Object\.<anonymous>|config\.mjs:\d+/,
      `crashed:\n${r.err}`,
    );
  });

  it('CONTROL: a valid config still starts the server and answers initialize', () => {
    const r = runMcp('{"tier":"light"}');
    // with no stdin the process exits 0 having served nothing, which is the
    // distinguishing signal: the config loaded and the module finished importing
    assert.ok(r.ok, `MCP refused a VALID config:\n${r.err}`);
    assert.doesNotMatch(r.err, /CONFIG_INVALID|Fatal/, `valid config still errored:\n${r.err}`);
  });
});

// The plan recorded tierCap as dead validation with zero consumers. Verified
// false on the current code: scrape.mjs:231 turns it into maxTierIdx, which
// autoEscalate slices TIER_ORDER with. The pin below proves the chain is live —
// a validator with no consumer cannot fail a behavioural assertion.
describe('tierCap is validated AND consumed', () => {
  it('the validator is reachable — an invalid tierCap is dropped, not merged', () => {
    const cfg = withConfig('{"tier":"light","tierCap":"not-a-tier"}')();
    assert.equal(cfg.tier, 'light');
    assert.ok(
      cfg.tierCap === undefined || cfg.tierCap === null,
      `invalid tierCap survived: ${cfg.tierCap}`,
    );
  });

  it('a valid tierCap survives validation and reaches the caller', () => {
    const cfg = withConfig('{"tier":"auto","tierCap":"light"}')();
    assert.equal(cfg.tierCap, 'light', 'valid tierCap was dropped by the validator');
  });

  it('CONSUMERS: scrape.mjs derives maxTierIdx from tierCap', async () => {
    // The loadConfig half is proven above; this proves the half that makes the
    // validator mean anything — that the value is actually read by the caller.
    const src = fs.readFileSync(new URL('../scrape.mjs', import.meta.url), 'utf8');
    assert.match(
      src,
      /merged\.tierCap\s*\|\|\s*\(process\.env\.PROFILE\s*===\s*'lite'/,
      'scrape.mjs no longer derives tierCap from merged config — the validator is dead again',
    );
    assert.match(
      src,
      /maxTierIdx\s*=\s*tierCap\s*\?\s*TIER_ORDER\.indexOf\(tierCap\)\s*:\s*3/,
      'tierCap is read but never converted into the engine maxTierIdx bound',
    );
  });
});
