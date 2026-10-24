// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs } from '../lib/args.mjs';

// why this pin: `parseArgs()` read the URL from exactly one position — `args[startIdx]`,
// the slot immediately after the subcommand. Every OTHER token fell into the flag loop,
// which did `arg.slice(2)` on it unconditionally. A URL written after a flag therefore had
// its first two characters removed and was filed as a flag name:
//
//   pagehaul --tier=light https://example.com/
//     → Unknown flags: --tps://example.com/        and url === null
//
// The URL was not merely misspelled — it was DESTROYED, and the CLI exited 1 on a
// perfectly valid command. The reproduction in the plan named `--crawl`, but that is
// where it was noticed, not where it lives: ANY flag before the URL did this, including
// `--tier=light`, `--extract title`, and `--sitemap`. Pinning only the reported call-site
// would have shipped the same bug through its siblings — the family rule.
//
// WHY NO EXISTING TEST CAUGHT IT: tests/args-config.test.mjs and args-llm.test.mjs cover
// parseArgs, but every case puts the URL first or second-to-last, in the one position the
// parser actually read. Not one exercised "flag, then URL". The shape was untested because
// nobody had written it down as a shape.
//
// MOCK-FREE: parseArgs is a pure function over argv. There is nothing to mock, and mocking
// would only obscure the exact input shape under test.

describe('a URL after a flag survives parseArgs (flag-position URL regression)', () => {
  // Family loop, not a single case. Each entry is a shape a user can plausibly type;
  // `unknown` must stay empty because a mangled URL surfaces as a phantom flag name, and
  // the url must come back byte-identical.
  const CASES = [
    ['the reported shape: --crawl then url', ['--crawl', 'https://example.invalid/']],
    ['a normal flag then url', ['--tier=light', 'https://example.invalid/']],
    ['a space-separated flag then url', ['--tier', 'light', 'https://example.invalid/']],
    ['deprecated --extract with a value', ['--extract', 'title', 'https://example.invalid/']],
    ['deprecated --sitemap on a sitemap url', ['--sitemap', 'https://example.invalid/sitemap.xml']],
    [
      'several flags before the url',
      ['--tier=light', '--format=markdown', '--no-cache', 'https://example.invalid/'],
    ],
    [
      'flag after a subcommand, url after the flag',
      ['scrape', '--tier=light', 'https://example.invalid/'],
    ],
    // FL-21: scheme-less URLs must not be eaten as flag values
    ['scheme-less url after flag', ['--tier=light', 'example.invalid/']],
    ['scheme-less url with path after flag', ['--format=markdown', 'example.invalid/path']],
    ['scheme-less url with query after flag', ['--no-cache', 'example.invalid?foo=bar']],
    [
      'several flags before scheme-less url',
      ['--tier=light', '--format=markdown', '--no-cache', 'example.invalid/'],
    ],
    ['subcommand then flag then scheme-less url', ['scrape', '--tier=light', 'example.invalid/']],
  ];

  for (const [label, argv] of CASES) {
    it(label, () => {
      const r = parseArgs(argv);
      const url = argv.filter((a) => !a.startsWith('--') && a !== 'light' && a !== 'title').pop();
      assert.equal(
        r.url,
        url,
        `URL was not recovered from ${JSON.stringify(argv)} — got ${JSON.stringify(r.url)}`,
      );
      assert.deepEqual(
        r._unknown ?? [],
        [],
        `a mangled URL surfaces as a phantom flag name: ${JSON.stringify(r._unknown)}`,
      );
    });
  }

  it('CONTROL: the trailing and leading forms that always worked still work', () => {
    // If this fails, the fix broke the working shapes rather than adding to them.
    assert.equal(
      parseArgs(['https://example.invalid/', '--crawl']).url,
      'https://example.invalid/',
    );
    assert.equal(parseArgs(['crawl', 'https://example.invalid/']).url, 'https://example.invalid/');
  });

  it('CONTROL: a genuine typo is still reported as unknown', () => {
    // The fix must not turn "unknown flag" detection into a rubber stamp — if a
    // misspelled flag were silently absorbed, the CLI's typo warning would be dead.
    const r = parseArgs(['--tiem=ultralight', 'https://example.invalid/']);
    assert.deepEqual(r._unknown, ['tiem']);
    assert.equal(r.url, 'https://example.invalid/');
  });

  it('CONTROL: a flag carrying its own value leaves no positional url', () => {
    // `--crawl=<url>` has no bare positional, so url must stay null. Asserting this stops a
    // future "fix" from inventing a url out of a flag's value.
    const r = parseArgs(['--crawl=https://example.invalid/']);
    assert.equal(r.url, null);
    assert.equal(r.crawl, 'https://example.invalid/');
    assert.deepEqual(r._unknown ?? [], []);
  });

  it('a second bare positional is reported, not silently dropped', () => {
    // Silently ignoring an argument is the same failure class as the bug being fixed:
    // the user believes they passed something and the tool disagrees without saying so.
    const r = parseArgs(['https://a.invalid/', 'https://b.invalid/']);
    assert.equal(r.url, 'https://a.invalid/');
    assert.deepEqual(r._unknown, ['https://b.invalid/']);
  });
});
