# New Session Prompt: Test Coverage Push + Skipped Test Resolution

## Copy this entire file into a new Claude Code session.

---

You are continuing work on the **pagehaul** project (`/home/light/projects/pagehaul/`). Read these files first:

1. `CLAUDE-SESSION.md` — current session state
2. `.vault/CLAUDE.md` — project rules and constraints (supersedes root CLAUDE.md)
3. `.vault/AGENTS.md` — full architecture reference
4. `.superpowers/sdd/progress.md` — task completion ledger

## Current State (as of 2026-07-23, commit 6316e56)

- **836 tests, 820 pass, 0 fail, 16 skip**
- **Line coverage: 85.33% / Branch: 81.85% / Function: 87.87%**
- Test framework: `node:test` + `node:assert/strict` (no external deps)
- Run tests: `cd src && npm test` (includes all subdirectory globs)
- Run specific: `cd src && node --experimental-test-module-mocks --test <files>`

### Per-File Coverage (sorted worst-first)

| File | Line % | Branch % | Func % | Uncovered Lines |
|------|--------|----------|--------|-----------------|
| `src/scrape.mjs` | 52.03% | 20.75% | 39.13% | 147-152, 156-159, 164-166, 203-223, 226-228, 234-237, 254-397, 407-412, 418-427, 433-456, 462-531, 541-542, 545-546, 556, 558, 566-568, 579-584, 602-604, 606-608, 612-616, 623-624, 653-654, 660-662, 678, 681-683, 686, 689, 696-720, 760-778 |
| `src/lib/browser.mjs` | 44.44% | 47.06% | 17.39% | 30-31, 38-39, 41-42, 49-64, 66-75, 77-79, 91-96, 106-109, 113-125, 161-165, 169-176, 213-264, 331-332, 335-359, 364-365, 370-376, 387-412, 417-507, 536-562, 568-594 |
| `src/serve.mjs` | 71.80% | 64.86% | 78.26% | 24-25, 28-29, 45-46, 128-129, 150-152, 204-206, 269-293, 306-307, 313-317, 340-347, 362-364, 375-381, 387-437, 443-444, 451-456, 468-470, 484-496, 502-504, 510-511, 518-523, 541-545, 550-572, 600-603, 607-610, 624-626, 637-638, 667-670, 689-690, 693-696, 712-715, 731-732 |
| `src/lib/args.mjs` | 66.82% | 100.00% | 66.67% | 110-180 |
| `src/lib/logger.mjs` | 79.31% | 66.67% | 50.00% | 19-21, 24-26 |
| `src/lib/turnstile.mjs` | 80.33% | 87.88% | 58.33% | 40-50, 115-116, 133-143, 150-169, 217-220 |
| `src/lib/mcp.mjs` | 81.13% | 81.01% | 76.47% | 291-308, 336-341, 365-370, 390-395, 411-461 |

### 16 Skipped Tests Breakdown

**Pre-existing (9 skips):**
- Rate limit / DNS flakes in SSRF tests (httpbin.org dependent)
- Chromium-dependent browser pool tests (skip when no Chromium)

**E2E-gated (7 skips):**
- `tests/e2e/full-lifecycle.test.mjs` — 4 skips (CLI scrape, MCP scrape, ops health, HTTP root)
- `tests/e2e/user-scenarios.test.mjs` — 3 skips (format validation: markdown, JSON, HTML)
- All gated behind `PAGEHAUL_E2E=1` because httpbin.org was returning 503

### Hard Constraints
- **No new npm dependencies** (10 deps budget)
- **2.7GB RAM budget** — no feature worth OOM
- **SSRF blocks localhost** — mock server URLs can't go through scraper pipeline
- Tests run with: `node --experimental-test-module-mocks --test`
- **SPDX header**: `// SPDX-License-Identifier: MIT` on every new file
- **URL redaction**: `redactUrl` from `src/lib/ssrf.mjs` — never ad-hoc

### Mock Patterns That Work
- `mock.module('../../lib/ssrf.mjs', { exports: { validateUrl: async () => true, ... } })` — must provide ALL 7 exports
- `_autoEscalate` injection in crawl opts — bypasses real fetch layer
- `createMockServer({routes})` is ASYNC, returns `Promise<{url, close()}>`
- `PAGEHAUL_E2E=1` gating: `const itIfE2E = process.env.PAGEHAUL_E2E === '1' ? it : it.skip;`

## Your Mission

**Create a comprehensive plan** to:
1. **Resolve all 16 skipped tests** — convert to mock-based or provide skip guards
2. **Push line coverage from 85.33% to 90%+** — focus on the lowest-coverage files
3. **Maintain 0 test failures** — all new tests must pass

## Planning Process (MANDATORY — do not skip steps)

### Phase 1: Research (use multiple specialists)

Launch these agents in parallel to gather perspectives:

1. **architect agent** — Analyze the 7 lowest-coverage files. For each, identify the uncovered code paths, what they do, and the most efficient way to test them. Prioritize by (lines gained / test complexity).

2. **code-explorer agent** — Trace the execution paths in `src/scrape.mjs` (52%) and `src/serve.mjs` (72%). Map every uncovered code block to a specific user action or error condition. Identify which paths are testable without network/Chromium.

3. **tdd-guide agent** — For each low-coverage file, propose specific test cases using AAA pattern. Focus on: what to mock, what to assert, and how to set up the test fixture.

4. **security-reviewer agent** — Identify which uncovered paths are security-sensitive (auth, SSRF, input validation). These MUST be tested regardless of coverage impact.

5. **Explore agent** — Search for any existing test utilities, helpers, or patterns in `src/tests/` that can be reused. Don't reinvent what exists.

### Phase 2: Brainstorm (multiple perspectives)

After research, launch a brainstorming session:

1. **planner agent** — Synthesize all research into a prioritized task list. Each task: what file, what tests, estimated coverage gain, complexity estimate.

2. **code-simplifier agent** — Review the plan for over-engineering. Flag any tests that test implementation details instead of behavior. Suggest simpler alternatives.

3. **pr-test-analyzer agent** — Evaluate the plan's test quality. Will these tests actually catch real bugs, or just inflate coverage numbers? Flag any "coverage theater."

### Phase 3: Validate (council review)

Run the plan through validation:

1. **code-reviewer agent** — Review the plan for technical correctness. Will the proposed mocks actually work? Are there dependency chain issues (like the ssrf.mjs 7-export requirement)?

2. **security-reviewer agent** — Second pass: are any security-critical paths still untested after the plan?

3. **performance-optimizer agent** — Will the new tests significantly increase test suite runtime? Flag any tests that take >5s.

### Phase 4: Refine (iterate until S-tier)

Based on council feedback:
1. Revise the plan to address all findings
2. If any reviewer flagged critical issues, re-run that reviewer on the revised plan
3. Continue until ALL reviewers return clean

### Phase 5: Final Plan

Write the final plan to `docs/superpowers/plans/2026-07-23-coverage-push.md` with:
- Task list (numbered, with file paths, test descriptions, estimated coverage gain)
- Phase gates (after every 5-6 tasks)
- Verification loop at the end
- Risk assessment per task
- Estimated total coverage gain

### Phase 6: Execution (resilient-execution)

Use the `superpowers:resilient-execution` skill to execute the plan. This handles:
- Fresh subagent per task
- Automatic retry on failure
- Progress tracking
- Phase gate verification

### Phase 7: Final Verification

After execution, run:
1. `cd src && npm test` — full suite, 0 failures
2. Coverage check — line ≥ 90%
3. Lint + format — clean
4. Regression tests — all pass
5. CLI smoke test — `node src/scrape.mjs scrape https://httpbin.org/html --tier=ultralight`

## Key Files to Read Before Starting

- `src/scrape.mjs` — CLI entry (52% coverage, most impactful)
- `src/serve.mjs` — HTTP server (72% coverage, many route handlers)
- `src/lib/browser.mjs` — Chromium wrapper (44% coverage, but Chromium-dependent)
- `src/lib/args.mjs` — CLI arg parsing (67% coverage, easily testable)
- `src/lib/mcp.mjs` — MCP server (81% coverage, some untested tool handlers)
- `src/tests/helpers/mock-server.mjs` — reusable mock server helper
- `src/tests/e2e-smoke.test.mjs` — example of PAGEHAUL_E2E gating pattern
- `src/tests/integration-cli-e2e.test.mjs` — example of CLI testing pattern

## Success Criteria

- Line coverage ≥ 90%
- 0 test failures
- 16 skipped tests reduced to ≤ 5 (only truly environment-dependent skips)
- All security-critical paths tested
- Test suite runtime < 5 minutes
- No new npm dependencies
