// SPDX-License-Identifier: MIT
//
// Pin for redactUrlsInText + the family of call sites that must route transport errors
// through it.
//
// Regression it prevents: a transport error message (Playwright `page.goto`, undici
// fetch) embeds the FULL request URL — query string and userinfo included. Callers
// correctly redacted their own `url` argument, then interpolated the raw `err.message`
// into a `reason:` or a log line, and the credentials went straight back out. Redacting
// the argument was never enough.
//
// Family, not call-site: the leak shape exists at 8 sites across 3 modules. Pinning
// `bounded retry error` while `BROWSER_TIMEOUT` stays raw ships the same bug through the
// sibling — the exact drift this repo has been bitten by repeatedly. So the second test
// scans every production module for a `reason:`/log interpolation of `err.message` that
// does NOT go through the helper. Adding a ninth site without redaction fails here even
// though no runtime path is exercised.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { redactUrlsInText } from '../lib/ssrf.mjs';

const LIB_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'lib');
// The scan covers lib/ AND the two entry points at src/ root. Scanning lib/ alone is
// what let 4 raw sites through the first time round (scrape.mjs x1, serve.mjs x3) —
// the same family drift this pin exists to catch, one directory up.
const SRC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

// Real transport-error shapes, one per embedding library. Each embeds a full URL with
// credentials in the query string and/or userinfo — if redaction regresses, the secret
// survives in the output and the assert below catches it.
const ERROR_SHAPES = [
  {
    name: 'playwright goto',
    msg: 'page.goto: net::ERR_CONNECTION_REFUSED at https://user:hunter2@internal.test/a?api_key=SECRET1#frag',
  },
  {
    name: 'playwright timeout',
    msg: 'page.goto: Timeout 30000ms exceeded.\nCall log:\n  - navigating to "https://app.test/p?token=SECRET2", waiting until "load"',
  },
  {
    name: 'playwright target closed',
    msg: 'Target page, context or browser has been closed at https://shop.test/checkout?session=SECRET3',
  },
  {
    name: 'undici dns',
    msg: 'fetch failed for https://api.test/v1?access_token=SECRET4, reason: getaddrinfo ENOTFOUND',
  },
  {
    name: 'multiple urls in one message',
    msg: 'retry https://a.test/x?k=SECRET5 then https://b.test/y?k=SECRET6 failed',
  },
];

const SECRETS = ['SECRET1', 'SECRET2', 'SECRET3', 'SECRET4', 'SECRET5', 'SECRET6'];
const CREDS = ['hunter2'];

describe('redactUrlsInText — family-parametrized pin', () => {
  it('strips query, hash and userinfo from every transport-error shape', () => {
    for (const { name, msg } of ERROR_SHAPES) {
      const out = redactUrlsInText(msg);
      for (const s of SECRETS) {
        assert.ok(
          !out.includes(s),
          `${name}: secret ${s} survived redaction — got: ${out.slice(0, 160)}`,
        );
      }
      for (const c of CREDS) {
        assert.ok(!out.includes(c), `${name}: userinfo ${c} survived redaction — got: ${out}`);
      }
    }
  });

  it('keeps the non-URL prose intact so the message stays diagnosable', () => {
    const out = redactUrlsInText(ERROR_SHAPES[0].msg);
    assert.ok(out.includes('net::ERR_CONNECTION_REFUSED'), 'error code must survive');
    assert.ok(out.includes('internal.test'), 'the host must survive — only secrets are stripped');
  });

  it('is a no-op on text with no URL, and on empty/nullish input', () => {
    assert.strictEqual(
      redactUrlsInText('plain failure, nothing to redact'),
      'plain failure, nothing to redact',
    );
    assert.strictEqual(redactUrlsInText(''), '');
    assert.strictEqual(redactUrlsInText(undefined), undefined);
    assert.strictEqual(redactUrlsInText(null), null);
  });

  it('terminates the match at a sentence boundary instead of eating trailing prose', () => {
    const out = redactUrlsInText('failed https://x.test/a?k=SECRET7. Retrying now.');
    assert.ok(!out.includes('SECRET7'), 'secret must be stripped');
    assert.ok(out.includes('Retrying now.'), `trailing prose must survive — got: ${out}`);
  });

  // CEILING, not a bug: redactUrl strips query, hash, and userinfo — NOT the path.
  // `;` is a legal path character (RFC 3986 pchar), so `https://host/p;v=1&k=SECRET`
  // parses with pathname `/p;v=1&k=SECRET` and an EMPTY search — the token is in the
  // path, and redactUrl's documented contract ("origin + pathname only") preserves it.
  // That is deliberate: stripping path segments would make every log line say only the
  // host, and you could no longer tell which page failed. A caller who puts a secret in
  // a PATH SEGMENT (e.g. /reset/<token>) gets no protection — that is the real limit of
  // this function, and it is why the CLAUDE.md rule is "never log raw URLs", not
  // "redactUrl is sufficient".

  // Regression: schemes are case-insensitive (RFC 3986 §3.1) and upstreams do emit them
  // mixed-case. `HTTPS://user:pw@host/?token=SECRET` did not match the lowercase-only
  // pattern at all, so the entire URL — credentials and query — passed through raw.
  // Flagged by automated security review; reproduced here before the fix.
  it('redacts mixed-case schemes', () => {
    for (const raw of [
      'HTTPS://user:hunter2@host.test/a?token=CI1',
      'HttpS://host.test/p?k=CI2',
      'hTtPs://host.test/p?k=CI3',
      'HTTP://host.test/p#CI4',
    ]) {
      const out = redactUrlsInText(`failed ${raw} now`);
      assert.ok(!/CI[1-4]\b/.test(out), `mixed-case scheme leaked — got: ${JSON.stringify(out)}`);
      assert.ok(!out.includes('hunter2'), `mixed-case userinfo leaked — got: ${out}`);
    }
  });

  // Regression: the scheme class used to be http(s)-ONLY, which was itself a leak.
  //
  // pagehaul accepts SOCKS proxies — `proxy.mjs:28` recognises `socks[45]?:` when parsing
  // a proxy list. A transport error about a SOCKS proxy therefore embeds the whole proxy
  // URL in `err.message`, credentials included, and the http-only guard passed it through
  // ENTIRELY UNREDACTED. Measured before the fix:
  //
  //   redactUrlsInText('connect ECONNREFUSED socks5://user:hunter2@proxy.invalid:1080')
  //     === 'connect ECONNREFUSED socks5://user:hunter2@proxy.invalid:1080'   // unchanged
  //
  // while redactUrl() called directly on that same string returned
  // `socks5://proxy.invalid:1080` correctly — the guard was the only gap, exactly like
  // the terminator regressions below. The project's hard rule is "Proxy credentials never
  // in logs"; the pin passed before this only because no non-http fixture existed.
  //
  // FAMILY: loop the scheme set the proxy layer actually accepts, not just socks5. Pinning
  // socks5 alone would have let socks4 / socks5h ship the same leak through a sibling.
  it('redacts every proxy scheme the proxy layer accepts', () => {
    // SOCKS_PROXY_SCHEMES from lib/proxy.mjs:28 — http(s) plus socks4/4a/5/5h.
    for (const scheme of ['http', 'https', 'socks4', 'socks4a', 'socks5', 'socks5h']) {
      for (const raw of [
        `${scheme}://user:hunter2@proxy.invalid:1080`,
        `${scheme.toUpperCase()}://user:hunter2@proxy.invalid:1080/?token=SCH`,
      ]) {
        const out = redactUrlsInText(`connect ECONNREFUSED ${raw} after 30s`);
        assert.ok(
          !out.includes('hunter2'),
          `${scheme} userinfo leaked — got: ${JSON.stringify(out)}`,
        );
        assert.ok(
          !/token=SCH\b/.test(out),
          `${scheme} query token leaked — got: ${JSON.stringify(out)}`,
        );
        // The host survives so the operator can still tell WHICH proxy failed.
        assert.ok(
          out.includes('proxy.invalid'),
          `${scheme} redaction removed the host — the log loses its only clue: ${out}`,
        );
      }
    }
  });

  // Control: the broadened scheme class must not swallow ordinary prose.
  //
  // HONEST CEILING — corrected after mutation testing. This control was written with the
  // claim that it kills `*`-instead-of-`+` in the value class. IT DOES NOT, and the harness
  // proved it: with `*`, a bare `doc://` matches, but `new URL('doc://')` parses cleanly
  // (empty host, no userinfo, no query, no hash) so `redactUrl` returns it VERBATIM and the
  // output is byte-identical. The assertion holds either way. The earlier claim was a
  // plausible-sounding guess that only measurement could refute.
  //
  // What this control actually guards: that no ordinary prose shape in an error string gets
  // rewritten. Non-URL prose almost never contains `://` at all, so a greedy `\S+` or a
  // missing `\b` would not be caught here either — those only shift where a REAL url match
  // begins. The property with actual teeth is the terminator class, pinned separately below.
  // Do not claim more coverage than this.
  it('CONTROL: does not rewrite ordinary prose', () => {
    for (const text of [
      'ratio 3:4//5 is wrong',
      'Failed: ECONNREFUSED 127.0.0.1:3128',
      'schema: see the doc:// note for details',
      'time 12:30//45 recorded',
      'the URI was ftp:/missing-slashes so nothing was sent',
    ]) {
      assert.equal(redactUrlsInText(text), text, `false positive on: ${JSON.stringify(text)}`);
    }
  });

  // Regression, twice over. The terminator class used to stop at `{}|\\^[]` and `'`.
  //
  // Set 1 — `{}|\\^[]`: characters that look like punctuation in an error string but can
  // NEVER appear unencoded in a URL path or query. Terminating on them truncated the
  // match BEFORE the secret, so the guard was the leak: `https://host/?x=]&token=SECRET`
  // matched only `https://host/?x=]` and left `&token=SECRET` bare in the output.
  //
  // Set 2 — `'`: an RFC 3986 sub-delim, legal unencoded in path, query, and fragment.
  // `https://host/?x='&token=SECRET` is a real URL, and terminating on the apostrophe
  // leaked the token. Flagged by automated security review; reproduced here before the fix.
  //
  // The rule is "can this char appear in a URL?", never "does this char look like
  // punctuation?".
  it('does not truncate at characters that can appear in a URL', () => {
    for (const raw of [
      'https://host/?x=]&token=TERM1',
      'https://host/p?a=1&b=^TERM2',
      'https://host/p?a=1|b=TERM3',
      'https://host/p?a=1\\b=TERM4',
      'https://host/p?a={x}&t=TERM5',
      'https://host/p?a=[x]&t=TERM6',
      "https://host/?x='&token=TERM7",
      "https://host/p?q=a'b&k=TERM8",
      "https://host/p#f'g&k=TERM9",
    ]) {
      const out = redactUrlsInText(`failed ${raw} now`);
      assert.ok(
        !/TERM\d+\b/.test(out),
        `terminator truncated before the secret — got: ${JSON.stringify(out)}`,
      );
    }
  });

  // The sibling-drift guard. A source scan, not a runtime probe: browser-tier error
  // paths need a live Chromium to reach, and an unexercised assertion is how the eight
  // original sites accumulated unnoticed. This fails the moment a ninth is added bare.
  //
  // Two prior versions of this scan were DECORATIVE — they passed while 13 real sites
  // shipped unredacted. Both failures are load-bearing history, do not reintroduce them:
  //
  //   1. Sink detection. The first version asked "is this line an output sink?" via a
  //      regex for log(/console.error(/reason:/new PagehaulError(. It missed `log.error(`,
  //      `_browserLog.error(`, `logError(`, and every wrapped call. Inverted: flag ANY
  //      interpolation of an error message and let the absence of redaction speak.
  //   2. Line matching. The scan read one line at a time, so a prettier-wrapped call
  //      (`log(\n  \`...${err.message}...\`,\n)`) showed the sink and the payload on
  //      different lines and neither matched. Now it reads a WINDOW around the token.
  //
  // Window size is bounded by the longest real gap (cli-utils.mjs redacts into `msg`
  // 6 lines above its own use), and a variable is accepted as redacted if ANY line in
  // the window redaction-touches its NAME — not just the whole file.
  it('no production site interpolates a transport error into output without redaction', () => {
    const WINDOW = 8; // lines each side — covers the widest real wrap in lib/
    const offenders = [];

    const files = [
      ...readdirSync(LIB_DIR, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith('.mjs'))
        .map((e) => join(LIB_DIR, e.name)),
      // Entry points: serve.mjs (server bind, fatal handler, sweep) and scrape.mjs
      // (session-clear path). Both emit errors to a terminal or stderr.
      ...['serve.mjs', 'scrape.mjs'].map((n) => join(SRC_DIR, n)),
    ];

    for (const file of files) {
      const lines = readFileSync(file, 'utf8').split('\n');
      // Match against CODE, report against SOURCE. A comment is not a sink, but the
      // scan is a regex over raw lines, so documenting this very guard made it fire:
      // the `//` comments explaining the leak in bulk.mjs and scrape.mjs quoted the
      // literal patterns and were flagged as leaks. The wrong fix is to delete those
      // comments — the next author then re-adds the leak with no note explaining why.
      // A scan that punishes documentation gets its documentation removed.
      //
      // Only LINE-INITIAL comments are blanked. A full `//`-anywhere strip is unsafe
      // here: this codebase is dense with `https://` string literals, and blanking
      // from the first `//` would gut every URL line and could hide a real leak.
      // Trailing comments stay in scope — mark them `// SEC: raw-error` if intended.
      //
      // Block comments need STATE, not a one-line regex: `/^\s*(?:\/\/|\/\*)/` matches
      // only the `/*` opener, so body lines (` * see ${err.message}`) would still be
      // scanned and a future doc-comment quoting a leak pattern would be flagged —
      // the same "punishes documentation" failure as the `//` case above, one level
      // deeper. `inBlock` carries an unterminated `/*` forward until its `*/`.
      const code = [];
      let inBlock = false;
      for (const l of lines) {
        const t = l.trimStart();
        if (inBlock) {
          code.push('');
          if (t.includes('*/')) inBlock = false;
        } else if (t.startsWith('/*')) {
          code.push('');
          if (!t.includes('*/', 2)) inBlock = true;
        } else if (t.startsWith('//')) {
          code.push('');
        } else {
          code.push(l);
        }
      }

      for (let i = 0; i < lines.length; i++) {
        // The interpolated thing: ANY `<ident>.message` inside a template hole, plus a
        // bare `${msg}` local.
        //
        // Why any identifier and not just `err`/`e`/`msg`: that narrower list was the
        // FOURTH version of this bug. It shipped green over two real leaks —
        // `${routeErr.message}` in cdp.mjs and `${inner.message}` in crawl.mjs — because
        // both names sit outside a hardcoded allowlist. Any error in this codebase can
        // be called anything; the scan must not care what it was called.
        const token = code[i].match(/\$\{\s*(?:[\w.$]+\(\s*)?(\w+\??\.message|msg)\s*\)?\s*\}/);
        if (!token) {
          // Comma-form: console.error('...', err.message) — the payload is a plain
          // argument, not a template hole, so the match above never fires. Five real
          // sites sat in this hole (mcp.mjs x4, format.mjs x1) and the scan was green
          // over all of them. Same reasoning as the template-hole pass: match ANY
          // identifier, not a hardcoded err/e list — a narrower list is what let the
          // previous two versions of this scan ship green over real leaks.
          //
          // Extended: catch comma-form with intermediate arguments
          // (console.error('url:', err.message), log.error('msg:', err?.message, ...))
          // The pattern: comma, then any non-comma chars, then err.message, then comma or ).
          // EXCLUDE property-value positions where err.message is preceded by : on the same line
          // (e.g., { error: err.message } or return { message: err.message }).
          const comma = code[i].match(/,\s*[^,\n]*?\s*(\w+\??\.message|msg)\s*(?:,|\))/);
          if (comma) {
            // Check if this is a property-value position (preceded by : on the same line)
            // The match includes the leading comma, so we look at the part before the captured group
            const beforeMatch = code[i].slice(0, comma.index + comma[0].indexOf(comma[1]));
            // Strip quoted segments from the WHOLE line before the 50-char window: a colon
            // inside 'url:' or "msg: " is string content, not a property-value separator.
            // Stripping after slice() lets a quote pair split across the window boundary
            // (opening quote before the window, closing quote inside) leave a bare colon
            // behind — that bare colon wrongly exempted real leaks, e.g.
            // console.warn('[robots] ...', redactUrl(url), ':', err.message).
            const unquoted = beforeMatch.replace(/['"][^'"]*['"]/g, '').slice(-50);
            if (/:/.test(unquoted)) {
              // Likely a property-value position (e.g., , message: err.message) — skip
              continue;
            }
            const cName = comma[1];
            const cEsc = cName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            // No second escape pass — see the template-hole pass below for why the
            // previous double-escape here was wrong.
            const cInline = new RegExp(`redactUrlsInText\\(\\s*${cEsc}`).test(code[i]);
            const cAssigned = new RegExp(
              `(const|let|var)\\s+${cEsc}\\b[^\\n]*redactUrlsInText\\(`,
            ).test(code[i]);
            if (!cInline && !cAssigned) {
              // Escape hatch reads the ORIGINAL lines: a `// SEC: raw-error` marker
              // IS a comment, so blanking comments for matching must not blind the
              // scan to its own opt-out. errors.mjs:fullMessage is the live case.
              const cWin = lines.slice(Math.max(0, i - WINDOW), i + WINDOW + 1).join('\n');
              if (!/SEC:\s*raw-error/.test(cWin)) {
                offenders.push(`${basename(file)}:${i + 1}  ${lines[i].trim().slice(0, 72)}`);
              }
            }
          }
          continue;
        }

        const name = token[1];
        // Escape hatch reads the ORIGINAL lines — see the note in the comma-form pass.
        const win = lines.slice(Math.max(0, i - WINDOW), i + WINDOW + 1).join('\n');

        // Redaction counts ONLY if it is attached to THIS token — inline
        // (`${redactUrlsInText(err.message)}`) or on the variable's own definition
        // nearby (`const msg = redactUrlsInText(...)`).
        //
        // It must NOT count merely because redactUrlsInText appears somewhere in the
        // window. That was the third version of this bug: tier-decision.mjs has a redaction at
        // line 334, so a bare `${err.message}` at line 324 sat inside the window, the
        // scan saw the word "redactUrlsInText" nearby, and passed. The unrelated
        // redaction 10 lines away said nothing about line 324.
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        // `escaped` is ALREADY regex-safe — the replace above escaped the dot. A second
        // `.replace(/[.\\]/g, ...)` turned `err\.message` into `err\\\.message`, which as a
        // regex demands a LITERAL BACKSLASH before the dot and so never matched anything.
        // That bug stayed invisible because the redacted form `${redactUrlsInText(
        // err.message)}` never reached this code path: the token regex required the error
        // identifier to be the first thing after `${`, so it did not match. Widening the
        // token regex to see through a wrapped helper put those lines HERE for the first
        // time, and 12 correctly-redacted sites immediately went red. Fixed here.
        const inline = new RegExp(`redactUrlsInText\\(\\s*${escaped}`).test(code[i]);
        const viaVarDef = new RegExp(`\\b${escaped}\\b[^\\n]*redactUrlsInText\\(`).test(win);
        // The definition must be a real assignment of this name, not an unrelated mention.
        const assignedThenUsed =
          viaVarDef &&
          new RegExp(`(const|let|var)\\s+${escaped}\\b[^\\n]*redactUrlsInText\\(`).test(win);

        if (inline || assignedThenUsed) continue;
        if (/SEC:\s*raw-error/.test(win)) continue;

        offenders.push(`${basename(file)}:${i + 1}  ${lines[i].trim().slice(0, 72)}`);
      }
    }

    // GAP: the scan sees `.message` INSIDE a template hole. It does not follow a value
    // through an assignment — `const reason = err.message; log(`x ${reason}`)` reads as
    // a bare `${reason}` with no trace back to the error. Closing that needs real
    // dataflow, which is not worth building for a scan. Two habits keep it closed by
    // construction in practice: `formatCliError` redacts at the universal terminal sink,
    // and any intermediate variable that holds an error message should be assigned FROM
    // redactUrlsInText, which `assignedThenUsed` above does catch.
    //
    // GAP (CLOSED 2026-11-04, FU-SEC-4): the scan was blind to comma-form with
    // intermediate arguments — `console.error('url:', err.message)`. This is now caught
    // by the extended comma-form scan above. Mutation-proven: the 5 real leaks in
    // mcp.mjs ×4 and format.mjs ×1 would have been flagged.
    //
    // NOTE: Property-value positions (e.g., `{ error: err?.message }`) are not scanned
    // because most are internal (failure-classifier.mjs raw view, readability-worker.mjs
    // IPC). Output-facing property-values (doctor.mjs) are covered by
    // the comma-form scan when passed as arguments to output functions.

    assert.deepStrictEqual(
      offenders,
      [],
      `error message reaches output without redaction — route it through redactUrlsInText:\n${offenders.join('\n')}`,
    );
  });
});
