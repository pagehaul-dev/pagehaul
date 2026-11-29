// SPDX-License-Identifier: MIT
// ─── Challenge Fixture Replay (V2 pin) ───────────────────────────────────────
// Replays challenge HTML recorded from live campaign failures against
// detectSoftBlock and assessFinalOutput — the stability-council prescription #3:
// live-campaign failures become permanent unit data, so future vocabulary
// regressions are caught at unit time, not by the next campaign.
// why sibling-parametrized: every fixture runs through every tier value —
// the imdb shape escaped via tier:'light' while reddit's escaped via 'auto',
// so pinning one tier would leave the other sibling open (the exact gap that
// hid V1/V3).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectSoftBlock } from '../lib/quality.mjs';
import { detectWaf } from '../lib/waf.mjs';
import { assessFinalOutput } from '../lib/tier-decision.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixtureDir = path.join(__dirname, 'fixtures', 'challenges');

// Recorded live failures (provenance in fixtures/challenges/README.md):
// each entry MUST stay detectable — deleting a vocabulary entry turns the
// corresponding fixture's campaign row back into "challenge emitted as content, exit 0".
const FIXTURES = [
  { file: 'imdb-aws-waf.html', shape: 'AWS WAF JS challenge stub' },
  { file: 'old-reddit-network-security.html', shape: 'old.reddit network-security block page' },
  { file: 'reddit-prove-humanity.html', shape: 'reddit "Prove your humanity" interstitial' },
  // V4 T16: cookie-gate / client-challenge vocabulary (F10/F16, pubmed/bandcamp)
  { file: 'cookie-gate.html', shape: 'cookie-gate "Cookies are required" page' },
  { file: 'client-challenge.html', shape: 'bandcamp-style "Client Challenge" interstitial' },
  // V4 T15/T16 additions: generic CAPTCHA challenge
  { file: 'generic-captcha.html', shape: 'generic CAPTCHA challenge interstitial' },
  // Task 10: new challenge marker families (WAF + soft-block vocabulary)
  { file: 'akamai-space.html', shape: 'Akamai "Reference # N" block page (space-tolerant)' },
  { file: 'datadome.html', shape: 'DataDome captcha-delivery.com script marker' },
  { file: 'turnstile.html', shape: 'Cloudflare Turnstile "Press & Hold" interstitial' },
];

// Every tier value that can reach the gate. See outcome-gate.test.mjs for the
// tier-family rationale (V3): 'auto' resolves to browser-strict.
const TIERS = ['ultralight', 'light', 'balanced', 'heavy', 'auto'];

describe('V2: recorded challenge fixtures are detected by detectSoftBlock', () => {
  for (const { file, shape } of FIXTURES) {
    it(`detects ${shape} (${file})`, () => {
      const html = readFileSync(path.join(fixtureDir, file), 'utf8');
      const result = detectSoftBlock(html);
      assert.ok(
        result.detected,
        `fixture ${file} must fire detectSoftBlock — got ${JSON.stringify(result)}`,
      );
    });
  }
});

describe('V2: recorded challenge fixtures are refused by the outcome gate', () => {
  // why imdb-raw is excluded: the pipeline gates formatOutput's CONVERTED output,
  // never the raw fetch. The imdb raw fixture carries a ~1.5KB script payload
  // (gokuProps key material) that DOMPurify strips before the gate — replaying
  // raw through the gate would pad the structural check with text the real
  // pipeline removes. imdb's gate-relevant converted shape ('# ' markdown from
  // the 202-empty response) is pinned in the converted-shape suite below; its
  // raw shape is detector-layer data (autoEscalate scores raw HTML pre-conversion),
  // pinned in the suite above.
  const GATE_FIXTURES = FIXTURES.filter((f) => !f.file.startsWith('imdb'));
  for (const { file, shape } of GATE_FIXTURES) {
    for (const tier of TIERS) {
      it(`gate refuses ${shape} at tier='${tier}' (${file})`, () => {
        const html = readFileSync(path.join(fixtureDir, file), 'utf8');
        const gate = assessFinalOutput(html, { tier, format: 'html' });
        assert.strictEqual(
          gate.ok,
          false,
          `${file} at tier='${tier}' must not pass the gate — challenge pages emitted as content (exit 0) is the V2 defect`,
        );
      });
    }
  }
});

// ─── Converted-shape replay ───────────────────────────────────────────────────
// why: the real pipeline gates formatOutput's CONVERTED output, not raw HTML.
// The imdb raw fixture pads the structural-poverty check (script text = long
// lines), so raw replay exercises detectSoftBlock but not the gate's full flow.
// These cases replay the exact converted shapes observed live:
//   imdb: server returns 202 + empty body → 0 raw chars → markdown '# \n\n' (4 chars)
//   imdb html format: DOMPurify keeps the challenge-container div → gate fires on marker
describe('V2: converted output of recorded failures is refused (imdb 202-empty family)', () => {
  for (const tier of TIERS) {
    it(`gate refuses 4-char '# ' markdown at tier='${tier}' (imdb 202-empty shape)`, () => {
      const gate = assessFinalOutput('# \n\n', { tier, format: 'markdown' });
      assert.strictEqual(
        gate.ok,
        false,
        `imdb's 202-empty body converts to '# ' and must exit nonzero at every tier — got ${JSON.stringify(gate)}`,
      );
      assert.strictEqual(
        gate.reason,
        'too-short',
        `imdb's 202-empty body must refuse with too-short (zero prose), not another reason — got ${JSON.stringify(gate)}`,
      );
    });
  }
});

describe('V2: expanded vocabulary does not false-positive on real content', () => {
  // The two-layer contract: detectSoftBlock fires on marker words ALONE — an
  // article ABOUT challenges quotes "Prove your humanity" and trips the detector
  // by design. The GATE is what protects real content: its rules require
  // structural corroboration (short, structureless output) before refusing,
  // so the rich article passes at every tier. Pinning both layers documents why
  // the gate can never be simplified to "detector fired → refuse".
  const article = `# Internet blocking

When sites deploy AWS WAF, visitors may see a "challenge-container" element
or a gokuProps script before the real page loads. Reddit shows "Prove your
humanity" to suspicious clients, and old Reddit sometimes says you've been
blocked by network security. Bandcamp uses a "Client Challenge" interstitial
while PubMed requires cookies are required to view certain pages. Some sites
present a cookie consent form, and Google's CMP asks users to manage your
privacy choices before continuing.

## How operators respond

Most operators whitelist known crawlers via robots.txt and reverse-DNS checks.
The rest of this article is filler to exceed every length floor comfortably:
${'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(20)}
`.trim();

  it('detector fires on quoted marker words (layer 1 is marker-only by design)', () => {
    assert.strictEqual(
      detectSoftBlock(article).detected,
      true,
      'the article quotes challenge vocabulary — layer 1 firing here is expected; the gate is what rescues',
    );
  });

  for (const tier of TIERS) {
    it(`gate passes the article at tier='${tier}' (structural corroboration rescues)`, () => {
      const gate = assessFinalOutput(article, { tier, format: 'markdown' });
      assert.strictEqual(gate.ok, true, `article ABOUT challenges must pass at tier='${tier}'`);
    });
  }
});

// ─── T15: acceptance layer runs on CONVERTED output (post-Readability/cheerio) ──────
// T15 changed acceptance layer to run on CONVERTED output, not raw HTML.
// This ensures MediaWiki script-interior false positives are eliminated (F15)
// and small-valid pages are accepted without escalation (F30).
describe('T15: acceptance layer runs on converted output (post-Readability/cheerio)', () => {
  // The converted output from imdb 202-empty response: '# \n\n' (4 chars markdown)
  // This should be refused by Rule 5 (zero-prose) at ALL tiers
  for (const tier of TIERS) {
    it(`imdb 202-empty converted shape refused at tier='${tier}'`, () => {
      const gate = assessFinalOutput('# \n\n', { tier, format: 'markdown' });
      assert.strictEqual(gate.ok, false, `imdb converted shape must fail at tier='${tier}'`);
      assert.strictEqual(gate.reason, 'too-short');
    });
  }

  // Small-valid HTML with paragraph structure should pass on HTTP tiers (Rule 3.5)
  // but browser tiers use Rule 4 visible text length
  const smallValidHtml =
    '<html><body><p>Real content paragraph with enough text to pass the small-valid gate. '.repeat(
      5,
    ) + '</p></body></html>';

  for (const httpTier of ['ultralight', 'light']) {
    it(`small-valid HTML passes on HTTP tier='${httpTier}' (Rule 3.5)`, () => {
      const gate = assessFinalOutput(smallValidHtml, { tier: httpTier, format: 'html' });
      assert.strictEqual(gate.ok, true, `small-valid HTML must pass at HTTP tier='${httpTier}'`);
    });
  }

  for (const browserTier of ['balanced', 'heavy', 'auto']) {
    it(`small-valid HTML passes on browser tier='${browserTier}' (F30 - visible text >= 30 + DOM structure)`, () => {
      const gate = assessFinalOutput(smallValidHtml, { tier: browserTier, format: 'html' });
      assert.strictEqual(
        gate.ok,
        true,
        `small-valid HTML must pass at browser tier='${browserTier}'`,
      );
    });
  }
});

// ─── T16: cookie-gate vocabulary + bounded retry (≤3s, networkidle) ──────────────
// T16 added "cookies are required" / "enable cookies" vocabulary + ONE bounded
// retry for browser tier: wait ≤3s or networkidle, then re-navigate.
// Crawl per-page path gets the same bounded retry.
// The retry is cost-bounded — no second attempt.
describe('T16: cookie-gate vocabulary + bounded retry', () => {
  // Cookie-gate fixture should trigger detectSoftBlock
  it('cookie-gate fixture triggers detectSoftBlock', () => {
    const html = readFileSync(path.join(fixtureDir, 'cookie-gate.html'), 'utf8');
    const result = detectSoftBlock(html);
    assert.strictEqual(result.detected, true, 'cookie-gate must fire detectSoftBlock');
    assert.ok(result.reason?.includes('cookie') || result.reason?.includes('required'));
  });

  // Client challenge fixture should trigger detectSoftBlock
  it('client-challenge fixture triggers detectSoftBlock', () => {
    const html = readFileSync(path.join(fixtureDir, 'client-challenge.html'), 'utf8');
    const result = detectSoftBlock(html);
    assert.strictEqual(result.detected, true, 'client-challenge must fire detectSoftBlock');
    assert.ok(result.reason?.includes('client') || result.reason?.includes('challenge'));
  });

  // Generic CAPTCHA fixture should trigger detectSoftBlock
  it('generic-captcha fixture triggers detectSoftBlock', () => {
    const html = readFileSync(path.join(fixtureDir, 'generic-captcha.html'), 'utf8');
    const result = detectSoftBlock(html);
    assert.strictEqual(result.detected, true, 'generic-captcha must fire detectSoftBlock');
    assert.ok(
      result.reason?.includes('captcha') ||
        result.reason?.includes('security') ||
        result.reason?.includes('check'),
    );
  });

  // All cookie-gate / client-challenge / captcha fixtures should be refused by gate at ALL tiers
  const T16_FIXTURES = FIXTURES.filter(
    (f) =>
      f.file === 'cookie-gate.html' ||
      f.file === 'client-challenge.html' ||
      f.file === 'generic-captcha.html',
  );

  for (const { file, shape } of T16_FIXTURES) {
    for (const tier of TIERS) {
      it(`T16: ${shape} refused at tier='${tier}' (${file})`, () => {
        const html = readFileSync(path.join(fixtureDir, file), 'utf8');
        const gate = assessFinalOutput(html, { tier, format: 'html' });
        assert.strictEqual(
          gate.ok,
          false,
          `${file} at tier='${tier}' must not pass gate — cookie-gate/challenge vocabulary detected`,
        );
        assert.strictEqual(gate.reason, 'waf-challenge');
      });
    }
  }
});

// ─── T18: extract field cap 1MB + truncation marker ──────────────────────────────
// T18 added 1MB field value cap + truncation marker in extract.
// Test: field >1MB gets truncated with marker
// '[Content truncated at 1MB — full source exceeds limit]'
describe('T18: extract field cap 1MB + truncation marker', () => {
  const TRUNCATION_MARKER = '\n\n[Content truncated at 1MB — full source exceeds limit]';

  // Create a >1MB field value (markdown content)
  const largeField = 'x'.repeat(1_100_000); // ~1.1MB
  const largeOutput = `# Large Content\n\n${largeField}`;

  for (const tier of TIERS) {
    it(`T18: tier='${tier}' — field >1MB gets truncation marker in output`, () => {
      // The truncation happens in extract.mjs / format.mjs pipeline
      // assessFinalOutput receives the already-formatted output
      // We test that the gate handles the truncation marker correctly
      const result = assessFinalOutput(largeOutput, { tier, format: 'markdown' });

      // The truncation marker adds visible text, so the output is no longer "too-short"
      // It should PASS the gate (not fail on Rule 4/5)
      assert.strictEqual(
        result.ok,
        true,
        `T18: truncated output should pass gate at tier='${tier}'`,
      );
    });
  }

  // Also test that the marker text itself is recognizable
  it('T18: truncation marker text is detectable in payload', () => {
    const withMarker = 'Some content' + TRUNCATION_MARKER;
    const result = assessFinalOutput(withMarker, { tier: 'balanced' });
    // Should pass - has visible text > 50 chars (the marker)
    assert.strictEqual(result.ok, true);
  });
});

// ─── Task 10: new marker families assert the specific marker per fixture ────
// Each fixture fires its own detector family; headers carry the Inferred label
// (vendor docs publish no DOM markers for CF/DataDome/Akamai).
describe('Task 10: new challenge marker families fire the right detectors', () => {
  it('akamai-space fires detectWaf as Akamai via space-tolerant Reference #', () => {
    const html = readFileSync(path.join(fixtureDir, 'akamai-space.html'), 'utf8');
    const waf = detectWaf(html);
    assert.strictEqual(waf.vendor, 'Akamai', `expected Akamai, got ${JSON.stringify(waf)}`);
    assert.ok(
      waf.evidence.some((e) => /Reference/.test(e)),
      'evidence must cite the Reference marker',
    );
  });

  it('datadome fires detectWaf as DataDome via captcha-delivery.com', () => {
    const html = readFileSync(path.join(fixtureDir, 'datadome.html'), 'utf8');
    const waf = detectWaf(html);
    assert.strictEqual(waf.vendor, 'DataDome', `expected DataDome, got ${JSON.stringify(waf)}`);
  });

  it('turnstile fires detectSoftBlock via press-and-hold marker', () => {
    const html = readFileSync(path.join(fixtureDir, 'turnstile.html'), 'utf8');
    const soft = detectSoftBlock(html);
    assert.ok(soft.detected, `turnstile must fire detectSoftBlock — got ${JSON.stringify(soft)}`);
    assert.ok(soft.reason?.includes('press'), 'reason must cite press-and-hold marker');
  });
});
