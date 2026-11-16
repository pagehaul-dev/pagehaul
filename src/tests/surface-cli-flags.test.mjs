// SPDX-License-Identifier: MIT
// Surface contract: post-PATH-A CLI flag surface (FL-36b/c)
// why: pins the exact CLI surface after PATH A removals (T36) and KNOWN_FLAGS export (T37)
// Any future addition that misses a surface fails a pin instead of drifting silently.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  KNOWN_FLAGS,
  SUBCOMMANDS,
  SUBCOMMAND_FLAGS,
  parseArgs,
  printSubcommandHelp,
} from '../lib/args.mjs';

const SRC_DIR = dirname(dirname(fileURLToPath(import.meta.url)));

describe('Surface: CLI flags (post-PATH-A)', () => {
  // ---- Exact-set pins ----

  it('SUBCOMMANDS is exactly the ratified 14 (incl. diagnose)', () => {
    const expected = [
      'browser-install',
      'completion',
      'config',
      'crawl',
      'diagnose',
      'doctor',
      'extract',
      'init',
      'map',
      'scrape',
      'serve',
      'session-list',
      'session-sweep',
      'watch',
    ];
    assert.deepEqual([...SUBCOMMANDS].sort(), expected);
  });

  it('KNOWN_FLAGS is exactly the post-PATH-A set (52 flags)', () => {
    const expected = [
      'all',
      'batch',
      'browser',
      'canvas-noise',
      'capture-xhr',
      'cdp-ca-file',
      'cdp-endpoint',
      'checkpoint',
      'checkpoint-cleanup',
      'checkpoint-interval',
      'checkpoint-path',
      'concurrency',
      'crawl-depth',
      'crawl-max-pages',
      'delay',
      'dry-run',
      'extract',
      'format',
      'google-search',
      'header',
      'host',
      'impersonate',
      'interval',
      'max-concurrent',
      'metadata',
      'no-cache',
      'no-check-robots',
      'no-rate-limit',
      'online',
      'out',
      'path',
      'port',
      'preset',
      'probe',
      'proxy',
      'proxy-list',
      'proxy-strategy',
      'quiet',
      'raw',
      'screenshot',
      'selector',
      'session',
      'session-clear',
      'solve-cf',
      'throttle',
      'tier',
      'tier-hint',
      'tierCap',
      'timeout',
      'verbose',
      'version',
      'wait-until',
    ];
    assert.deepEqual([...KNOWN_FLAGS].sort(), expected);
  });

  it('SUBCOMMAND_FLAGS covers every subcommand with exact flag sets', () => {
    // scrape
    assert.deepEqual(SUBCOMMAND_FLAGS.scrape.sort(), [
      'batch',
      'browser',
      'canvas-noise',
      'cdp-ca-file',
      'cdp-endpoint',
      'concurrency',
      'format',
      'google-search',
      'header',
      'impersonate',
      'metadata',
      'no-cache',
      'no-rate-limit',
      'no-rotate-ua',
      'out',
      'proxy',
      'proxy-list',
      'proxy-strategy',
      'quiet',
      'screenshot',
      'selector',
      'session',
      'session-clear',
      'solve-cf',
      'tier',
      'timeout',
      'verbose',
      'wait-until',
    ]);
    // crawl — no browser/session/wait-until/proxy-list/proxy-strategy: crawl() has
    // no seam for them (engine choice and persistent context live inside one
    // scrapeUrl call; crawl fetches per page through autoEscalate).
    assert.deepEqual(SUBCOMMAND_FLAGS.crawl.sort(), [
      'checkpoint',
      'checkpoint-interval',
      'checkpoint-path',
      'crawl-depth',
      'crawl-max-pages',
      'format',
      'no-cache',
      'no-rate-limit',
      'out',
      'proxy',
      'quiet',
      'session-clear',
      'throttle',
      'tier',
      'timeout',
      'verbose',
    ]);
    // extract — only what runExtract honours; --tier/--proxy/--browser/--selector/--wait-until/
    // --no-cache/--no-rate-limit reach nothing on this path (fetchAndExtract takes a timeout and
    // always uses the light→ultralight fetch, with its own unconditional cache).
    assert.deepEqual(SUBCOMMAND_FLAGS.extract.sort(), [
      'extract',
      'preset',
      'quiet',
      'timeout',
      'verbose',
    ]);
    // map
    assert.deepEqual(SUBCOMMAND_FLAGS.map.sort(), ['proxy', 'quiet', 'timeout', 'verbose']);
    // serve
    assert.deepEqual(SUBCOMMAND_FLAGS.serve.sort(), ['host', 'port']);
    // doctor
    assert.deepEqual(SUBCOMMAND_FLAGS.doctor.sort(), ['online', 'probe']);
    // config
    assert.deepEqual(SUBCOMMAND_FLAGS.config.sort(), ['path', 'raw']);
    // completion
    assert.deepEqual(SUBCOMMAND_FLAGS.completion, []);
    // init
    assert.deepEqual(SUBCOMMAND_FLAGS.init, []);
    // session-sweep
    assert.deepEqual(SUBCOMMAND_FLAGS['session-sweep'].sort(), ['dry-run']);
    // session-list
    assert.deepEqual(SUBCOMMAND_FLAGS['session-list'].sort(), ['all']);
    // watch
    assert.deepEqual(SUBCOMMAND_FLAGS.watch.sort(), [
      'format',
      'interval',
      'proxy',
      'quiet',
      'selector',
      'tier',
      'timeout',
      'verbose',
    ]);
    // diagnose
    assert.deepEqual(SUBCOMMAND_FLAGS.diagnose.sort(), [
      'format',
      'proxy',
      'quiet',
      'tier',
      'timeout',
      'verbose',
    ]);
    // browser-install
    assert.deepEqual(SUBCOMMAND_FLAGS['browser-install'], ['browser']);

    // Family loop: the hand-listed pins above are blind to any NEW subcommand —
    // diagnose/browser-install were in SUBCOMMANDS but missing here, so their
    // flags never reached completions. Loop the whole set so an omission fails.
    for (const sub of SUBCOMMANDS) {
      assert.ok(
        Array.isArray(SUBCOMMAND_FLAGS[sub]),
        `SUBCOMMAND_FLAGS is missing a key for "${sub}"`,
      );
    }
    // and no key exists for something that is not a subcommand
    for (const key of Object.keys(SUBCOMMAND_FLAGS)) {
      assert.ok(SUBCOMMANDS.has(key), `SUBCOMMAND_FLAGS has a stale key "${key}"`);
    }
  });

  // ---- Absence pins (post-PATH-A removals) ----

  it('DEPRECATED_FLAGS no longer exists on args.mjs', async () => {
    const m = await import('../lib/args.mjs');
    assert.equal(m.DEPRECATED_FLAGS, undefined);
  });

  it('the 3 removed modal flags are absent from KNOWN_FLAGS', () => {
    // 'extract' is still a valid flag (--extract=spec for extract subcommand)
    const removed = ['crawl', 'sitemap', 'block-webrtc'];
    for (const f of removed) {
      assert.equal(KNOWN_FLAGS.has(f), false, `Removed flag "${f}" must not be in KNOWN_FLAGS`);
    }
  });

  it('crawl-delay alias is absent from KNOWN_FLAGS', () => {
    assert.equal(KNOWN_FLAGS.has('crawl-delay'), false);
  });

  // ---- Parse behavior pins ----

  it('every known flag is accepted by parseArgs (no unknown)', () => {
    for (const flag of KNOWN_FLAGS) {
      const res = parseArgs([`--${flag}=test`]);
      assert.equal(res._unknown, undefined, `Flag --${flag} should not be unknown`);
    }
  });

  it('unknown flags trigger fatal exit 1 via _unknown', () => {
    const res = parseArgs(['--totally-bogus-flag=123']);
    assert.ok(res._unknown?.includes('totally-bogus-flag'));
  });

  it('--format=bogus fails fast at validation (not in parseArgs)', () => {
    // parseArgs only does syntactic acceptance; format validation is in scrapeUrl
    const res = parseArgs(['scrape', 'https://example.com', '--format=bogus']);
    assert.equal(res.format, 'bogus'); // accepted syntactically
    assert.ok(!res._unknown?.includes('format'));
  });

  // ---- Help text pins ----

  it('scrape help lists every VALID_FORMATS value incl. jsonl', () => {
    // Capture stdout
    const origLog = console.log;
    let output = '';
    console.log = (...args) => {
      output += args.join(' ') + '\n';
    };
    try {
      printSubcommandHelp('scrape');
    } finally {
      console.log = origLog;
    }
    for (const fmt of ['markdown', 'html', 'json', 'citation', 'jsonl']) {
      assert.ok(output.includes(fmt), `Help must mention format: ${fmt}`);
    }
  });

  it('serve help lists all 7 HTTP routes incl. /watch with no BFS wording', () => {
    const origLog = console.log;
    let output = '';
    console.log = (...args) => {
      output += args.join(' ') + '\n';
    };
    try {
      printSubcommandHelp('serve');
    } finally {
      console.log = origLog;
    }
    const routes = ['/health', '/scrape', '/crawl', '/extract', '/map', '/metrics', '/watch'];
    for (const route of routes) {
      assert.ok(output.includes(route), `Help must mention route: ${route}`);
    }
    assert.ok(!output.includes('BFS'), 'Help must not use BFS wording for crawl');
  });

  // why: `extract` advertised --format in its help and accepted the flag while
  // runExtract always wrote JSON — a typed value passed validation and vanished.
  // The rejection must fire BEFORE any fetch, so this pin stays offline.
  it('extract rejects a typed non-JSON --format instead of silently ignoring it', () => {
    const r = spawnSync(
      process.execPath,
      ['scrape.mjs', 'extract', 'https://example.com', '--format=markdown'],
      { cwd: SRC_DIR, encoding: 'utf8', timeout: 30_000 },
    );
    assert.equal(r.status, 1, `expected exit 1, got ${r.status}: ${r.stderr}`);
    assert.match(r.stderr, /extract always outputs JSON/);
  });

  // and the honest value must still get through the guard (it then stops at the
  // missing-URL check, which is what proves the guard let it pass).
  it('extract does not reject --format=json', () => {
    const r = spawnSync(process.execPath, ['scrape.mjs', 'extract', '--format=json'], {
      cwd: SRC_DIR,
      encoding: 'utf8',
      timeout: 30_000,
    });
    assert.doesNotMatch(r.stderr, /extract always outputs JSON/);
    assert.match(r.stderr, /requires a URL/);
  });
});
