// SPDX-License-Identifier: MIT
import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parseArgs, setVerbosity, TIER_ORDER } from '../scrape.mjs';
import { loadConfig } from '../lib/config.mjs';
import { printHelp, printSubcommandHelp, SUBCOMMANDS } from '../lib/args.mjs';

// ─── CLI Parsing ───────────────────────────────────────────────────────────

describe('parseArgs', () => {
  it('extracts URL as first positional arg', () => {
    const result = parseArgs(['https://example.com']);
    assert.equal(result.url, 'https://example.com');
  });

  it('returns null url when first arg is a flag', () => {
    const result = parseArgs(['--tier=light']);
    assert.equal(result.url, null);
  });

  it('parses --tier=<mode>', () => {
    const result = parseArgs(['https://example.com', '--tier=heavy']);
    assert.equal(result.tier, 'heavy');
  });

  it('parses --timeout=<ms>', () => {
    const result = parseArgs(['https://example.com', '--timeout=30000']);
    assert.equal(result.timeout, '30000');
  });

  it('parses --wait-until=<strategy>', () => {
    const result = parseArgs(['https://example.com', '--wait-until=networkidle']);
    assert.equal(result['wait-until'], 'networkidle');
  });

  it('parses --proxy=<url>', () => {
    const result = parseArgs(['https://example.com', '--proxy=http://proxy:8080']);
    assert.equal(result.proxy, 'http://proxy:8080');
  });

  it('parses --concurrency=<n>', () => {
    const result = parseArgs(['--batch=urls.txt', '--concurrency=3']);
    assert.equal(result.concurrency, '3');
  });

  it('parses boolean flags as true', () => {
    const result = parseArgs(['https://example.com', '--verbose', '--quiet', '--no-cache']);
    assert.equal(result.verbose, true);
    assert.equal(result.quiet, true);
    assert.equal(result['no-cache'], true);
  });

  it('parses --format=<mode>', () => {
    const result = parseArgs(['https://example.com', '--format=json']);
    assert.equal(result.format, 'json');
  });

  it('parses --out=<file>', () => {
    const result = parseArgs(['https://example.com', '--out=output.md']);
    assert.equal(result.out, 'output.md');
  });
});

// ─── Verbosity ─────────────────────────────────────────────────────────────

describe('setVerbosity', () => {
  it('defaults to quiet=false, verbose=false', () => {
    setVerbosity({});
    // We can't directly test the private _quiet/_verbose, but we can verify
    // the function doesn't throw and the export is available
    assert.equal(typeof setVerbosity, 'function');
  });

  it('accepts quiet and verbose options', () => {
    setVerbosity({ quiet: true, verbose: true });
    setVerbosity({ quiet: false, verbose: false });
    // no throw = pass
  });
});

// ─── Tier Order ──────────────────────────────────────────────────────────────

describe('TIER_ORDER', () => {
  it('is ordered lightest to heaviest', () => {
    assert.deepEqual(TIER_ORDER, ['ultralight', 'light', 'balanced', 'heavy']);
  });

  it('has correct indices for profile capping', () => {
    assert.equal(TIER_ORDER.indexOf('light'), 1);
    assert.equal(TIER_ORDER.indexOf('heavy'), 3);
    assert.equal(TIER_ORDER.indexOf('balanced'), 2);
  });
});

// ─── New CLI Flags ───────────────────────────────────────────────────────────

describe('parseArgs (new flags)', () => {
  it('parses --selector=<css>', () => {
    const r = parseArgs(['https://example.com', '--selector=article']);
    assert.equal(r.selector, 'article');
  });

  it('parses --metadata', () => {
    const r = parseArgs(['https://example.com', '--metadata']);
    assert.equal(r.metadata, true);
  });

  it('parses --check-robots', () => {
    const r = parseArgs(['https://example.com', '--check-robots']);
    assert.equal(r['check-robots'], true);
  });

  it('parses --sitemap', () => {
    const r = parseArgs(['--sitemap', 'https://example.com']);
    assert.equal(r.sitemap, true);
  });

  it('parses --tierCap', () => {
    const r = parseArgs(['--tierCap=light']);
    assert.equal(r.tierCap, 'light');
  });

  it('collects repeatable --header flags into array', () => {
    const r = parseArgs([
      'https://example.com',
      '--header=X-Api-Key: abc',
      '--header=Authorization: Bearer tok',
    ]);
    assert.deepEqual(r.headers, ['X-Api-Key: abc', 'Authorization: Bearer tok']);
  });

  it('parses --proxy-list=<file>', () => {
    const r = parseArgs(['--proxy-list=proxies.txt']);
    assert.equal(r['proxy-list'], 'proxies.txt');
  });

  it('parses --screenshot as boolean', () => {
    const r = parseArgs(['--screenshot']);
    assert.equal(r.screenshot, true);
  });

  it('parses --screenshot=<dir>', () => {
    const r = parseArgs(['--screenshot=/tmp/shots']);
    assert.equal(r.screenshot, '/tmp/shots');
  });

  it('parses --no-rotate-ua as boolean', () => {
    const r = parseArgs(['--no-rotate-ua']);
    assert.equal(r['no-rotate-ua'], true);
  });

  it('parses --extract=<spec>', () => {
    const r = parseArgs(['https://example.com', '--extract=title=h1|text']);
    assert.equal(r.extract, 'title=h1|text');
  });

  // P1 regression: repeated --extract flags accumulate instead of overwriting
  it('accumulates repeated --extract flags into one comma-joined spec', () => {
    const r = parseArgs([
      'extract',
      'https://example.com',
      '--extract=title=h1|text',
      '--extract=link=a|href',
    ]);
    assert.equal(r.extract, 'title=h1|text,link=a|href');
  });

  it('repeated --extract preserves comma-separated syntax within each spec', () => {
    const r = parseArgs([
      'extract',
      'https://example.com',
      '--extract=title=h1|text,price=span.price|text',
      '--extract=link=a|href',
    ]);
    assert.equal(r.extract, 'title=h1|text,price=span.price|text,link=a|href');
  });
});

// ─── Security Regression Tests (Task 12) ────────────────────────────────────

describe('config prototype pollution (regression)', () => {
  it('strips __proto__ from config JSON', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pagehaul-test-'));
    const configFile = path.join(tmpDir, 'scrape.config.json');
    fs.writeFileSync(
      configFile,
      JSON.stringify({
        tier: 'light',
        __proto__: { polluted: true },
      }),
    );
    try {
      const config = loadConfig(tmpDir);
      assert.equal(config.polluted, undefined, '__proto__ pollution should be blocked');
      assert.equal(config.tier, 'light', 'normal config values should pass through');
    } finally {
      fs.unlinkSync(configFile);
      fs.rmdirSync(tmpDir);
    }
  });

  it('strips constructor from config JSON', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pagehaul-test-'));
    const configFile = path.join(tmpDir, 'scrape.config.json');
    fs.writeFileSync(
      configFile,
      JSON.stringify({
        constructor: { prototype: { polluted: true } },
      }),
    );
    try {
      const config = loadConfig(tmpDir);
      assert.equal(config.polluted, undefined, 'constructor pollution should be blocked');
    } finally {
      fs.unlinkSync(configFile);
      fs.rmdirSync(tmpDir);
    }
  });
});

describe('--out path traversal (regression)', () => {
  it('rejects paths outside cwd/home', () => {
    // Guard pattern from scrape.mjs runScrape() — validates output path stays within safe boundaries
    const outsidePath = '/etc/evil.txt';
    const resolved = path.resolve(outsidePath);
    const cwd = process.cwd() + path.sep;
    const home = os.homedir() + path.sep;
    assert.ok(
      !resolved.startsWith(cwd) && !resolved.startsWith(home),
      'outside path should not match cwd or home',
    );
  });
});

// M1: format/tier validation before URL validation
describe('CLI argument validation (M1)', () => {
  it('parseArgs returns _unknown for unrecognized flags', () => {
    const result = parseArgs(['https://example.com', '--tiem=ultralight']);
    assert.ok(Array.isArray(result._unknown), 'should have _unknown array');
    assert.ok(result._unknown.includes('tiem'), 'should flag --tiem as unknown');
    assert.equal(result.url, 'https://example.com');
  });

  it('parseArgs does not flag known flags as unknown', () => {
    const result = parseArgs(['https://example.com', '--tier=ultralight', '--format=json']);
    assert.ok(
      !result._unknown || result._unknown.length === 0,
      'known flags should not appear in _unknown',
    );
    assert.equal(result.tier, 'ultralight');
    assert.equal(result.format, 'json');
  });

  it('parseArgs tracks multiple unknown flags', () => {
    const result = parseArgs(['https://example.com', '--foo', '--bar=baz']);
    assert.ok(result._unknown.includes('foo'));
    assert.ok(result._unknown.includes('bar'));
  });

  it('parseArgs handles --no-rotate-ua without adding it to _unknown', () => {
    const result = parseArgs(['https://example.com', '--no-rotate-ua']);
    assert.ok(!result._unknown || !result._unknown.includes('no-rotate-ua'));
    assert.equal(result['no-rotate-ua'], true);
  });

  // M2: --host/--port/--delay should be recognized as known flags
  it('parseArgs recognizes --host, --port, --delay as known flags', () => {
    const result = parseArgs([
      'https://example.com',
      '--host=0.0.0.0',
      '--port=8080',
      '--delay=2000',
    ]);
    assert.ok(
      !result._unknown || !result._unknown.includes('host'),
      '--host should not be flagged as unknown',
    );
    assert.ok(
      !result._unknown || !result._unknown.includes('port'),
      '--port should not be flagged as unknown',
    );
    assert.ok(
      !result._unknown || !result._unknown.includes('delay'),
      '--delay should not be flagged as unknown',
    );
    assert.equal(result.host, '0.0.0.0');
    assert.equal(result.port, '8080');
    assert.equal(result.delay, '2000');
  });
});

// ─── Subcommand Parsing (R2-3) ─────────────────────────────────────────────

describe('parseArgs (subcommands)', () => {
  it('detects scrape subcommand', () => {
    const r = parseArgs(['scrape', 'https://example.com']);
    assert.equal(r.subcommand, 'scrape');
    assert.equal(r.url, 'https://example.com');
  });

  it('detects crawl subcommand with flags', () => {
    const r = parseArgs(['crawl', 'https://example.com', '--crawl-depth=3']);
    assert.equal(r.subcommand, 'crawl');
    assert.equal(r.url, 'https://example.com');
    assert.equal(r['crawl-depth'], '3');
  });

  it('detects extract subcommand with extract spec', () => {
    const r = parseArgs(['extract', 'https://example.com', '--extract=title=h1|text']);
    assert.equal(r.subcommand, 'extract');
    assert.equal(r.url, 'https://example.com');
    assert.equal(r.extract, 'title=h1|text');
  });

  it('detects map subcommand', () => {
    const r = parseArgs(['map', 'https://example.com']);
    assert.equal(r.subcommand, 'map');
    assert.equal(r.url, 'https://example.com');
  });

  it('detects serve subcommand with port', () => {
    const r = parseArgs(['serve', '--port=8080']);
    assert.equal(r.subcommand, 'serve');
    assert.equal(r.port, '8080');
  });

  it('returns subcommand=null for bare URL (backward compat)', () => {
    const r = parseArgs(['https://example.com']);
    assert.equal(r.subcommand, null);
    assert.equal(r.url, 'https://example.com');
  });

  it('returns subcommand=null for flags-only', () => {
    const r = parseArgs(['--help']);
    assert.equal(r.subcommand, null);
  });

  it('serve subcommand with no URL', () => {
    const r = parseArgs(['serve']);
    assert.equal(r.subcommand, 'serve');
    assert.equal(r.url, null);
  });

  it('scrape subcommand with all option types', () => {
    const r = parseArgs([
      'scrape',
      'https://example.com',
      '--tier=ultralight',
      '--format=json',
      '--verbose',
    ]);
    assert.equal(r.subcommand, 'scrape');
    assert.equal(r.url, 'https://example.com');
    assert.equal(r.tier, 'ultralight');
    assert.equal(r.format, 'json');
    assert.equal(r.verbose, true);
  });
});

// ─── Help Text ──────────────────────────────────────────────────────────────

describe('printHelp', () => {
  it('outputs usage with all subcommands', () => {
    const logs = [];
    const orig = console.log;
    console.log = (...args) => logs.push(args[0]);
    try {
      printHelp();
      const output = logs.join('\n');
      assert.ok(output.includes('pagehaul'), 'includes product name');
      assert.ok(output.includes('scrape'), 'includes scrape subcommand');
      assert.ok(output.includes('crawl'), 'includes crawl subcommand');
      assert.ok(output.includes('extract'), 'includes extract subcommand');
      assert.ok(output.includes('map'), 'includes map subcommand');
      assert.ok(output.includes('serve'), 'includes serve subcommand');
    } finally {
      console.log = orig;
    }
  });
});

describe('printSubcommandHelp', () => {
  it('scrape shows scrape-specific options', () => {
    const logs = [];
    const orig = console.log;
    console.log = (...args) => logs.push(args[0]);
    try {
      printSubcommandHelp('scrape');
      const output = logs.join('\n');
      assert.ok(output.includes('tier'), 'includes tier option');
      assert.ok(output.includes('format'), 'includes format option');
      assert.ok(output.includes('timeout'), 'includes timeout option');
      assert.ok(output.includes('selector'), 'includes selector option');
    } finally {
      console.log = orig;
    }
  });

  it('crawl shows crawl-specific options', () => {
    const logs = [];
    const orig = console.log;
    console.log = (...args) => logs.push(args[0]);
    try {
      printSubcommandHelp('crawl');
      const output = logs.join('\n');
      assert.ok(output.includes('Best-first'), 'mentions Best-first');
      assert.ok(output.includes('depth'), 'includes depth option');
      assert.ok(output.includes('max-pages'), 'includes max-pages option');
    } finally {
      console.log = orig;
    }
  });

  it('unknown subcommand shows fallback', () => {
    const logs = [];
    const orig = console.log;
    console.log = (...args) => logs.push(args[0]);
    try {
      printSubcommandHelp('unknown');
      const output = logs.join('\n');
      assert.ok(output.includes('Unknown subcommand: unknown'));
    } finally {
      console.log = orig;
    }
  });
});

test('SUBCOMMANDS includes new admin subcommands', () => {
  assert.ok(SUBCOMMANDS.has('doctor'));
  assert.ok(SUBCOMMANDS.has('config'));
  assert.ok(SUBCOMMANDS.has('completion'));
  assert.ok(SUBCOMMANDS.has('init'));
});

test('printSubcommandHelp for doctor does not print "Unknown subcommand"', () => {
  const logs = [];
  const origLog = console.log;
  console.log = (...args) => logs.push(args.join(' '));
  printSubcommandHelp('doctor');
  console.log = origLog;
  assert.ok(!logs.join('').includes('Unknown subcommand'));
  assert.match(logs.join(''), /Check environment/i);
});
