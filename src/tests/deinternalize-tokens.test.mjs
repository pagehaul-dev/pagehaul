// SPDX-License-Identifier: MIT
// Pin: public root shadows (CLAUDE.md, AGENTS.md) carry no internal tokens.
// The de-internalization pass stripped PR/T/FL/OC/H3/Phase/campaign/date/
// commit-hash tokens from the gotchas so the public surface reads as
// standalone documentation. This pin fails if any reappear — a regression
// would reintroduce maintainer-internal jargon into the public artifact.
//
// Runs on clones too (plain it): root shadows are the public artifact.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..', '..');

// Curated to the shapes the de-internalization actually removed. Each is
// specific enough not to match ordinary prose (e.g. `v4` lowercase in
// "real-world-v4" paths is fine; `\(V[14]\)` matches only the parenthetical
// token that was stripped).
const INTERNAL_TOKENS = [
  /\bPR[1-5]\b/, // PR1..PR5 fix references
  /\bT\d{2}\b/, // T13, T25 task ids
  /\bFL-\d+\b/, // FL-46
  /\bOC\d\b/, // OC2
  /\bH3\b/, // the H3 degraded-arm guard
  /\bPhase \d/, // Phase 0.3
  /campaign[ -]v[34]/, // campaign v3 / campaign-v4
  /\(V[14]\)/, // (V1) / (V4) parentheticals
  /\(ingested\)/, // dangling (ingested)
  /\(council follow-ups\)/, // dangling parenthetical
  /council 20\d\d-\d\d-\d\d/, // dated council references
  /`(?![0-9]{7}`)[0-9a-f]{7}`/, // backtick commit hashes (not all-decimal values like 1048576)
];

describe('public root shadows carry no internal tokens', () => {
  for (const name of ['CLAUDE.md', 'AGENTS.md', 'README.md', 'QUICKSTART.md']) {
    it(`${name} is free of internal PR/T/FL/OC/H3/Phase/campaign/date/hash tokens`, () => {
      const doc = join(REPO_ROOT, name);
      if (!existsSync(doc)) return;
      const lines = readFileSync(doc, 'utf8').split('\n');
      const offenders = [];
      for (let i = 0; i < lines.length; i++) {
        for (const pat of INTERNAL_TOKENS) {
          if (pat.test(lines[i])) {
            offenders.push(`${name}:${i + 1}: ${pat} → ${lines[i].trim().slice(0, 120)}`);
          }
        }
      }
      assert.deepStrictEqual(
        offenders,
        [],
        `internal tokens leaked into public ${name}:\n${offenders.join('\n')}`,
      );
    });
  }
});
