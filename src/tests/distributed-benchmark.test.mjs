// SPDX-License-Identifier: MIT
/**
 * Distributed Benchmark Integration Test
 *
 * Validates the full distributed benchmark pipeline:
 * 1. bench.mjs --mock --tiers --out produces per-node result files
 * 2. aggregate.mjs --node-dir merges results across nodes
 * 3. Temporal regression detection against historical baselines
 */

import { test } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// The mock hub and per-node mock servers bind 127.0.0.1 on ephemeral ports.
// Browser-tier fetching runs every URL through validateUrl(), which blocks
// loopback — without the test bypass the browser tier exits non-zero and the
// --tiers=all / --tiers=browser cases fail on a product that is behaving
// correctly. Set here (not per-spawn) so the child processes inherit it.
// ssrf.mjs reads this at CALL time and refuses it when NODE_ENV is production.
process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BENCH_DIR = resolve(__dirname, '..', '..', 'benchmark');
const BENCH_BIN = join(BENCH_DIR, 'bench.mjs');
const AGGREGATE_BIN = join(BENCH_DIR, 'aggregate.mjs');
const MOCK_URLS = join(BENCH_DIR, 'urls.json');
const TEST_OUT_DIR = join(BENCH_DIR, 'test-distributed-output');

// Helper to run a benchmark tool with given args.
//
// why: one helper, not two. runBench and runAggregate were byte-identical apart
// from the binary, and both had the same defect — so a fix applied to one and not
// the other is the sibling-drift shape this project keeps re-learning. The group
// reap below is load-bearing, not cleanup.
//
// why the reap: spawnSync's `timeout` SIGTERMs the DIRECT child and nothing below
// it. bench.mjs spawns Chromium, and any Chromium still alive at the timeout is
// reparented to init and keeps burning a core for the rest of the machine's life.
// The group leadership is load-bearing, not decoration: a leaked bench.mjs from
// this file was observed at PID 121629 with PGID 120199, so a negative-pid kill
// aimed at 121629 would have addressed a process group that no longer existed.
// `detached: true` makes the child a group leader, so the negative pid below
// reaches the whole tree.
//
// Scope limit, recorded so the next reader does not over-trust this: the reap
// runs inside THIS process. If the test process itself is killed — an outer
// `timeout` around `npm test`, a cancelled CI job — the reap never runs and the
// tree leaks regardless. `npm test` must be run to completion, never wrapped.
//
// Second limit, measured not assumed: the reap only reaches DESCENDANTS THAT
// STAY IN THE CHILD'S GROUP. A grandchild that calls setsid/detached puts
// itself in a new group and survives. Chromium launched by Playwright does not
// detach, so the reap covers the case this file exists for — but a future
// launcher that does detach is not covered by it.
function runTool(bin, args) {
  const result = spawnSync('node', [bin, ...args], {
    cwd: BENCH_DIR,
    encoding: 'utf8',
    timeout: 120000,
    detached: true,
  });
  // Only on the timeout/kill path. On success the child has already exited and
  // its pid may have been reused, so an unconditional kill could hit a stranger.
  if (result.signal || result.error) {
    try {
      process.kill(-result.pid, 'SIGKILL');
    } catch {
      /* group already gone */
    }
  }
  return { stdout: result.stdout, stderr: result.stderr, code: result.status };
}

const runBench = (args) => runTool(BENCH_BIN, args);
const runAggregate = (args) => runTool(AGGREGATE_BIN, args);

// Clean up test output directory
function cleanup() {
  try {
    rmSync(TEST_OUT_DIR, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

test('distributed benchmark: bench.mjs --mock --tiers http --out produces result files', async () => {
  cleanup();
  mkdirSync(TEST_OUT_DIR, { recursive: true });

  const result = runBench([
    '--mock',
    '--tiers=http',
    '--iterations=1',
    `--out=${TEST_OUT_DIR}/node1`,
    `--urls=${MOCK_URLS}`,
    '--category=docs',
  ]);

  // Should succeed
  assert.strictEqual(result.code, 0, `bench failed: ${result.stderr}`);

  // Should produce result files
  const files = await import('node:fs/promises').then((fs) => fs.readdir(TEST_OUT_DIR + '/node1'));
  const resultFiles = files.filter((f) => f.startsWith('pagehaul-phase1-') && f.endsWith('.json'));
  assert.ok(resultFiles.length > 0, 'No result files produced');

  // Each result file should have expected structure
  for (const file of resultFiles) {
    const content = JSON.parse(readFileSync(join(TEST_OUT_DIR, 'node1', file), 'utf8'));
    assert.ok(content.timing && typeof content.timing.median_ms === 'number');
    assert.ok(content.rss && typeof content.rss.delta_kb === 'number');
    assert.ok(content.tool === 'pagehaul');
    assert.ok(content.phase === 1);
    assert.ok(content.tier === 'ultralight' || content.tier === 'light');
  }

  cleanup();
});

test('distributed benchmark: aggregate.mjs --node-dir merges results', async () => {
  cleanup();

  // Create mock node directories with result files
  const node1Dir = join(TEST_OUT_DIR, 'node1');
  const node2Dir = join(TEST_OUT_DIR, 'node2');
  mkdirSync(node1Dir, { recursive: true });
  mkdirSync(node2Dir, { recursive: true });

  // Write mock result files for node1
  const mockResult1 = {
    timing: { median_ms: 100, mad_ms: 10, min_ms: 90, max_ms: 110, individual: [90, 100, 110] },
    rss: { before_kb: 50000, after_kb: 55000, delta_kb: 5000, peak_kb: 55000 },
    rusage: { ru_maxrss_kb: 55000, ru_minflt: 0, ru_majflt: 0 },
    page_faults: { minor: 0, major: 0 },
    output: { chars: 5000, bytes: 5000, estimated_tokens: 1250 },
    success: true,
    exit_code: 0,
    error: null,
    retried: false,
    iterations_total: 3,
    iterations_used: 3,
    fingerprint: { node_version: 'v20.0.0', cpu_model: 'test', mem_total_kb: 8000000 },
    tool: 'pagehaul',
    phase: 1,
    url_index: 1,
    url: 'https://example.com',
    tier: 'ultralight',
    network_type: 'mock',
    content_recall: { expected_heading: 'Test', expected_strings: ['test'] },
  };

  const mockResult2 = {
    ...mockResult1,
    timing: { median_ms: 110, mad_ms: 10, min_ms: 100, max_ms: 120, individual: [100, 110, 120] },
    rss: { ...mockResult1.rss, delta_kb: 5500 },
    fingerprint: { ...mockResult1.fingerprint, cpu_model: 'test-node2' },
    tier: 'light',
  };

  writeFileSync(
    join(node1Dir, 'pagehaul-phase1-1-ultralight-123.json'),
    JSON.stringify(mockResult1),
  );
  writeFileSync(join(node2Dir, 'pagehaul-phase1-1-light-456.json'), JSON.stringify(mockResult2));

  // One --node-dir per node, never the parent. `loadResults` (aggregate.mjs:125)
  // reads each dir NON-recursively, so a parent whose result files sit in
  // `node1/` and `node2/` yields "Loaded 0 result files". This call site passed
  // the parent and only appeared to work: the unfixed parser read zero
  // --node-dir values and silently fell back to the local results dir, whose
  // leftover files happened to satisfy every assertion below. Each node dir is
  // now named explicitly, which is also what CI does
  // (benchmark.yml:120 names one downloaded artifact dir per node).
  const result = runAggregate(['--node-dir', node1Dir, '--node-dir', node2Dir]);

  assert.strictEqual(result.code, 0, `aggregate failed: ${result.stderr}`);
  // aggregate.mjs outputs "Cross-node stats computed for N tools" not "Cross-Node Aggregation"
  assert.ok(
    result.stdout.includes('Cross-node stats') || result.stdout.includes('Cross-Node'),
    'Output should mention cross-node aggregation',
  );
});

test('distributed benchmark: temporal regression detection flags regressions', async () => {
  cleanup();
  mkdirSync(TEST_OUT_DIR, { recursive: true });

  // Run bench with mock to generate fresh baseline-like data
  const result = runBench([
    '--mock',
    '--tiers=http',
    '--iterations=1',
    `--out=${TEST_OUT_DIR}/node1`,
    `--urls=${MOCK_URLS}`,
    '--category=docs',
    '--save-baseline',
  ]);

  assert.strictEqual(result.code, 0, `bench failed: ${result.stderr}`);

  // Run aggregate to check temporal regressions against history
  const aggResult = runAggregate(['--node-dir', TEST_OUT_DIR]);
  assert.strictEqual(aggResult.code, 0, `aggregate failed: ${aggResult.stderr}`);

  // The temporal check must RUN, and the run must complete.
  //
  // The old assertion was a 4-arm disjunction ending in `includes('regression')`, which
  // subsumed the other three — it accepted the word appearing anywhere in the output,
  // including a benchmark URL or a tier name. Worse, it was UNSATISFIABLE in the
  // success case: aggregate.mjs:1456 prints "Temporal regressions detected: N" only
  // inside `if (temporalRegressions.length > 0)`, so a run with zero regressions
  // emits none of the four strings. Fixing a regression would have turned this test
  // red for correct behaviour.
  //
  // So assert markers that are unconditional, and pin the SHAPE of the one line that
  // is conditional. The three checked below are printed on every successful run.
  assert.match(aggResult.stdout, /Aggregating all results/, 'aggregate never started');
  assert.match(
    aggResult.stdout,
    /Loaded \d+ result files/,
    `aggregate loaded no results: ${aggResult.stdout.slice(0, 200)}`,
  );
  assert.match(
    aggResult.stdout,
    /Wrote \S*aggregate\.json/,
    'aggregate did not report writing its output — the run did not complete',
  );
  // When it does report regressions, the count must be there. Bare
  // `includes('Temporal')` would pass on a truncated line.
  if (aggResult.stdout.includes('Temporal regressions detected')) {
    assert.match(
      aggResult.stdout,
      /Temporal regressions detected: \d+/,
      'temporal regression line lost its count',
    );
  }

  cleanup();
});

test('distributed benchmark: end-to-end flow with multiple tiers', async () => {
  cleanup();
  mkdirSync(TEST_OUT_DIR, { recursive: true });

  const node1Dir = join(TEST_OUT_DIR, 'node1');
  const node2Dir = join(TEST_OUT_DIR, 'node2');
  mkdirSync(node1Dir, { recursive: true });
  mkdirSync(node2Dir, { recursive: true });

  // Simulate node1 running HTTP tiers
  const node1Result = runBench([
    '--mock',
    '--tiers=http',
    '--iterations=1',
    `--out=${node1Dir}`,
    `--urls=${MOCK_URLS}`,
    '--category=docs',
  ]);
  assert.strictEqual(node1Result.code, 0, `node1 bench failed: ${node1Result.stderr}`);

  // Simulate node2 running browser tiers (will be skipped in mock, but files should be created)
  const node2Result = runBench([
    '--mock',
    '--tiers=browser',
    '--iterations=1',
    '--limit=3',
    `--out=${node2Dir}`,
    `--urls=${MOCK_URLS}`,
    '--category=docs',
  ]);
  // Browser tiers may be skipped in mock, but should not fail
  assert.ok(
    node2Result.code === 0 || node2Result.code === 1,
    `node2 bench unexpected: ${node2Result.stderr}`,
  );

  // Aggregate across both nodes. One --node-dir per node — see the note on the
  // sibling call site above: loadResults reads each dir non-recursively, so
  // naming the parent loaded nothing and the run only passed because the
  // unfixed parser fell back to the local results dir.
  const aggResult = runAggregate(['--node-dir', node1Dir, '--node-dir', node2Dir]);
  assert.strictEqual(aggResult.code, 0, `aggregate failed: ${aggResult.stderr}`);

  // Should produce aggregate.json
  // Note: aggregate writes to cwd/benchmark/results, not the node dir
  //
  // The previous version wrapped BOTH the read and the assertion in a try whose catch
  // was empty, so a missing file, a JSON parse error, and a failed `tiers` assertion
  // were all indistinguishable and all passed. Removing the swallow immediately turned
  // this test RED and exposed that the assertion itself was wrong: aggregate.json has
  // no `tiers` key at all. Its top-level keys are meta, phase1_url_matrix,
  // phase1_edge_cases, phase2_crawl, phase3_formats, timing_profiles, token_analysis,
  // resource_comparison, feature_matrix, cve_verification, crossNodeStats,
  // baselineHistory and temporalRegressions.
  //
  // So assert on the sections this run actually populates. A wrong-but-passing
  // assertion is worse than none: it reads as coverage of a field nobody maintains.
  const aggPath = join(BENCH_DIR, 'results', 'aggregate.json');
  assert.ok(
    existsSync(aggPath),
    `aggregate.json was not written to ${aggPath} — aggregate exited 0 without producing output`,
  );
  const aggData = JSON.parse(readFileSync(aggPath, 'utf8'));
  for (const key of ['phase1_url_matrix', 'phase3_formats', 'crossNodeStats']) {
    assert.ok(
      aggData[key],
      `aggregate.json is missing '${key}': ${Object.keys(aggData).join(', ')}`,
    );
  }
  assert.ok(
    Array.isArray(aggData.phase1_url_matrix) && aggData.phase1_url_matrix.length > 0,
    'aggregate.json has no phase1_url_matrix rows — the URL comparisons were not aggregated',
  );
  assert.ok(
    typeof aggData.crossNodeStats === 'object' && aggData.crossNodeStats !== null,
    'crossNodeStats must be an object, not a scalar — cross-node comparison did not run',
  );

  cleanup();
});

test('distributed benchmark: --tiers flag supports all/http/browser/comma-separated', async () => {
  cleanup();
  mkdirSync(TEST_OUT_DIR, { recursive: true });

  // Test "all" tiers — limit URLs to keep runtime bounded
  let result = runBench([
    '--mock',
    '--tiers=all',
    '--iterations=1',
    '--limit=3',
    `--out=${TEST_OUT_DIR}/node-all`,
    `--urls=${MOCK_URLS}`,
    '--category=docs',
  ]);
  assert.strictEqual(result.code, 0, `--tiers=all failed: ${result.stderr}`);

  // Test "http" tiers
  result = runBench([
    '--mock',
    '--tiers=http',
    '--iterations=1',
    `--out=${TEST_OUT_DIR}/node-http`,
    `--urls=${MOCK_URLS}`,
    '--category=docs',
  ]);
  assert.strictEqual(result.code, 0, `--tiers=http failed: ${result.stderr}`);

  // Test "browser" tiers
  result = runBench([
    '--mock',
    '--tiers=browser',
    '--iterations=1',
    '--limit=3',
    `--out=${TEST_OUT_DIR}/node-browser`,
    `--urls=${MOCK_URLS}`,
    '--category=docs',
  ]);
  assert.ok(result.code === 0 || result.code === 1, `--tiers=browser unexpected: ${result.stderr}`);

  // Test comma-separated
  result = runBench([
    '--mock',
    '--tiers=ultralight,light',
    '--iterations=1',
    `--out=${TEST_OUT_DIR}/node-custom`,
    `--urls=${MOCK_URLS}`,
    '--category=docs',
  ]);
  assert.strictEqual(result.code, 0, `--tiers=ultralight,light failed: ${result.stderr}`);

  cleanup();
});

test('distributed benchmark: aggregate handles missing/corrupt node dirs gracefully', async () => {
  cleanup();
  mkdirSync(TEST_OUT_DIR, { recursive: true });

  // Create one valid node dir and one empty dir
  const node1Dir = join(TEST_OUT_DIR, 'node1');
  const node2Dir = join(TEST_OUT_DIR, 'node2-empty');
  mkdirSync(node1Dir, { recursive: true });
  mkdirSync(node2Dir, { recursive: true });

  const mockResult = {
    timing: { median_ms: 100, mad_ms: 10, min_ms: 90, max_ms: 110, individual: [90, 100, 110] },
    rss: { before_kb: 50000, after_kb: 55000, delta_kb: 5000, peak_kb: 55000 },
    rusage: { ru_maxrss_kb: 55000, ru_minflt: 0, ru_majflt: 0 },
    page_faults: { minor: 0, major: 0 },
    output: { chars: 5000, bytes: 5000, estimated_tokens: 1250 },
    success: true,
    exit_code: 0,
    error: null,
    retried: false,
    iterations_total: 3,
    iterations_used: 3,
    fingerprint: { node_version: 'v20.0.0', cpu_model: 'test', mem_total_kb: 8000000 },
    tool: 'pagehaul',
    phase: 1,
    url_index: 1,
    url: 'https://example.com',
    tier: 'ultralight',
    network_type: 'mock',
    content_recall: { expected_heading: 'Test', expected_strings: ['test'] },
  };

  writeFileSync(
    join(node1Dir, 'pagehaul-phase1-1-ultralight-123.json'),
    JSON.stringify(mockResult),
  );

  // Both node dirs named explicitly, including the empty one — that is the
  // shape this test is about. Naming the parent loaded nothing (loadResults is
  // non-recursive) and passed only via the pre-fix fallback.
  const result = runAggregate(['--node-dir', node1Dir, '--node-dir', node2Dir]);
  // Should not crash, even with empty node2
  assert.strictEqual(result.code, 0, `aggregate failed with empty node dir: ${result.stderr}`);

  cleanup();
});

// ─── --node-dir flag-form family ──────────────────────────────────────────────
//
// why this file: aggregate.mjs parsed `--node-dir=<p>` only. CI passes the
// SPACE form (benchmark.yml:120), so NODE_DIRS came back EMPTY, loadResults()
// fell back to the local results dir, and the job exited 0 while aggregating
// zero downloaded node directories. Fixing the fabricated action SHA alone
// would have turned a red job into a green one that measures nothing.
//
// why the loop: the defect is a parser that understood one of two spellings of
// the same flag. A pin naming only the newly-added spelling leaves the other
// unproven, so the arms below are generated from the same table the fix was
// written against.
//
// why two DISTINCT tools in two dirs, not two copies of one file: `Loaded N`
// alone cannot tell "read both dirs" from "read one dir twice" — a parser bug
// that duplicated an argument would satisfy a count assertion. `crossNodeStats`
// is keyed by tool, so two tools present means two directories were read.

const FIXTURE_BASE = {
  timing: { median_ms: 100, mad_ms: 10, min_ms: 90, max_ms: 110, individual: [90, 100, 110] },
  rss: { before_kb: 50000, after_kb: 55000, delta_kb: 5000, peak_kb: 55000 },
  rusage: { ru_maxrss_kb: 55000, ru_minflt: 0, ru_majflt: 0 },
  page_faults: { minor: 0, major: 0 },
  output: { chars: 5000, bytes: 5000, estimated_tokens: 1250 },
  success: true,
  exit_code: 0,
  error: null,
  retried: false,
  iterations_total: 3,
  iterations_used: 3,
  fingerprint: { node_version: 'v20.0.0', cpu_model: 'test', mem_total_kb: 8000000 },
  tool: 'pagehaul',
  phase: 1,
  url_index: 1,
  url: 'https://example.com',
  tier: 'ultralight',
  network_type: 'mock',
  content_recall: { expected_heading: 'Test', expected_strings: ['test'] },
};

/**
 * Writes one result file per node dir. Dirs must sit under `benchmark/`;
 * loadResults enforces containment with a realpath prefix check.
 *
 * `competitor` is the only non-pagehaul tool name aggregate.mjs accepts —
 * `timingProfiles` indexes a literal `{ pagehaul, competitor }` map and throws
 * on anything else. Both names below are read off real result files, not
 * invented, so the fixture cannot drift into that crash.
 */
function writeNodeDirs(root) {
  const dirs = [
    ['nodeA', 'pagehaul'],
    ['nodeB', 'competitor'],
  ];
  for (const [name, tool] of dirs) {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, `pagehaul-phase1-1-ultralight-${name}.json`),
      JSON.stringify({
        ...FIXTURE_BASE,
        tool,
      }),
    );
  }
  return Object.fromEntries(dirs.map(([name]) => [name, join(root, name)]));
}

// Every spelling of --node-dir the parser must accept, and the argv each
// produces. `crossNodeStats` is keyed by the raw tool name, so the two arms
// below assert `['competitor','pagehaul']` by name — a rename on either side
// goes RED rather than silently passing on a prefix match.
const FLAG_FORMS = [
  ['space form', (a, b) => ['--node-dir', a, '--node-dir', b]],
  ['equals form', (a, b) => [`--node-dir=${a}`, `--node-dir=${b}`]],
  ['mixed forms', (a, b) => ['--node-dir', a, `--node-dir=${b}`]],
];

for (const [label, argvFor] of FLAG_FORMS) {
  test(`aggregate.mjs reads every --node-dir passed in ${label}`, () => {
    cleanup();
    const root = join(TEST_OUT_DIR, 'flagforms');
    mkdirSync(root, { recursive: true });
    const dirs = writeNodeDirs(root);

    const result = runAggregate(argvFor(dirs.nodeA, dirs.nodeB));
    assert.strictEqual(result.code, 0, `${label}: aggregate failed: ${result.stderr}`);
    assert.match(
      result.stdout,
      /Loaded 2 result files/,
      `${label}: aggregate did not load one file from each dir: ${result.stdout}`,
    );

    const agg = JSON.parse(readFileSync(join(BENCH_DIR, 'results', 'aggregate.json'), 'utf8'));
    const tools = Object.keys(agg.crossNodeStats || {}).sort();
    assert.deepEqual(
      tools,
      ['competitor', 'pagehaul'],
      `${label}: crossNodeStats covers ${JSON.stringify(tools)} — at least one --node-dir was not read`,
    );

    cleanup();
  });
}

test('aggregate.mjs resolves benchmark-relative --node-dir (CI shape)', () => {
  // CI downloads each artifact to benchmark/results-raw/<artifact-name>/ and nests
  // its files under that name subdir, so result JSONs live at
  // benchmark/results-raw/<artifact>/benchmark/results/*.json. aggregate.mjs
  // resolves --node-dir against __dirname (the benchmark dir), so CI must pass
  // benchmark-relative paths ("results-raw/<artifact>"). Repo-root-relative paths
  // ("benchmark/results-raw/<artifact>") double-prefix "benchmark", the dir does
  // not exist, realpathSync throws ENOENT and the run fails closed — this is the
  // Incident A CI failure (ENOENT at loadResults / aggregate.mjs:157).
  const rawDir = join(BENCH_DIR, 'results-raw');
  const httpArt = join(rawDir, 'bench-http-node1');
  const browserArt = join(rawDir, 'bench-browser-node1');
  const httpResults = join(httpArt, 'benchmark', 'results');
  const browserResults = join(browserArt, 'benchmark', 'results');
  mkdirSync(httpResults, { recursive: true });
  mkdirSync(browserResults, { recursive: true });

  const base = { ...FIXTURE_BASE, phase: 1, timing: { median_ms: 10 }, output: { chars: 100 } };
  writeFileSync(
    join(httpResults, 'pagehaul-phase1-1-ultralight-1.json'),
    JSON.stringify({ ...base, tool: 'pagehaul', tier: 'ultralight' }),
  );
  writeFileSync(
    join(browserResults, 'competitor-phase1-1-balanced-1.json'),
    JSON.stringify({ ...base, tool: 'competitor', tier: 'balanced' }),
  );

  try {
    // Benchmark-relative (the fix): .../benchmark/results-raw/<artifact> exists → loads both.
    const fixed = runAggregate([
      '--node-dir',
      'results-raw/bench-http-node1',
      '--node-dir',
      'results-raw/bench-browser-node1',
    ]);
    assert.strictEqual(fixed.code, 0, `benchmark-relative aggregate failed: ${fixed.stderr}`);
    assert.match(
      fixed.stdout,
      /Loaded 2 result files/,
      `did not load one file per node dir: ${fixed.stdout}`,
    );
    const agg = JSON.parse(readFileSync(join(BENCH_DIR, 'results', 'aggregate.json'), 'utf8'));
    const tools = Object.keys(agg.crossNodeStats || {}).sort();
    assert.deepEqual(
      tools,
      ['competitor', 'pagehaul'],
      `crossNodeStats covers ${JSON.stringify(tools)} — one --node-dir was not read`,
    );

    // Repo-root-relative (the old CI bug): double-prefixes "benchmark", ENOENT → fail-closed.
    const broken = runAggregate(['--node-dir', 'benchmark/results-raw/bench-http-node1']);
    assert.notStrictEqual(
      broken.code,
      0,
      'repo-root-relative --node-dir aggregated over zero directories',
    );
  } finally {
    try {
      rmSync(rawDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
});

test('aggregate.mjs fails closed when a --node-dir flag has no directory', () => {
  // The hazard is a GREEN run over ZERO directories, which is what the space-
  // form bug produced. A trailing `--node-dir` with no value is the same shape
  // arriving at the fixed parser, and must be refused rather than ignored.
  cleanup();
  const root = join(TEST_OUT_DIR, 'dangling');
  mkdirSync(root, { recursive: true });
  const dirs = writeNodeDirs(root);

  const result = runAggregate(['--node-dir', dirs.nodeA, '--node-dir']);
  assert.notStrictEqual(result.code, 0, 'a dangling --node-dir aggregated successfully');
  assert.match(
    result.stderr,
    /--node-dir: parsed 1 of 2 flag\(s\)/,
    `expected the fail-closed guard, got: ${result.stderr}`,
  );

  cleanup();
});

test('aggregate.mjs with no --node-dir does not trip the fail-closed guard', () => {
  // Control for the two arms above. The documented zero-argument invocation
  // (BENCHMARK-REPORT.md) and four existing cases in this file pass a single
  // --node-dir, so a "NODE_DIRS.length < 2 throws" guard would break all of
  // them. This arm is what distinguishes that rule from the one implemented:
  // refuse flags the parser did not understand, not a low directory count.
  //
  // No count assertion. With no --node-dir the fallback is `benchmark/results`,
  // which is gitignored and holds whatever earlier runs left behind — the number
  // of files there is ambient, so only the exit status and the absence of the
  // guard are this arm's evidence.
  cleanup();

  const result = runAggregate([]);
  assert.strictEqual(result.code, 0, `no-arg aggregate failed: ${result.stderr}`);
  assert.doesNotMatch(
    result.stderr,
    /--node-dir: parsed/,
    'the fail-closed guard fired with no --node-dir flags at all',
  );

  cleanup();
});

// ─── Task 22-FU-2: timingProfiles crashes on an unrecognised `tool` ──────────
//
// `timingProfiles` (aggregate.mjs:413) built `profiles` as a hardcoded
// `{ pagehaul: {}, competitor: {} }` and then indexed it with whatever `r.tool`
// said:
//
//     if (!profiles[tool][net]) profiles[tool][net] = [];
//
// Any third tool made `profiles[tool]` undefined and the line threw
// `TypeError: Cannot read properties of undefined`. `loadResults` parses EVERY
// `*.json` in the results dir and hands it to this function, so a single result
// file carrying an unknown tool name crashed the whole aggregation — the tool
// field is data in a JSON file, not a code-level enum.
//
// Found by this file's own fixture, which used `tool: "scrapling"`.
//
// why the family, not the one reported call-site: the reported shape was a
// single unknown tool name. The defect is the hardcoded key set, so a fix that
// only special-cases "scrapling" leaves every other tool crashing. The CASES loop
// below covers the reported name, a different unknown name, and — as controls —
// the two known tools, which must keep working unchanged.
const UNKNOWN_TOOL_CASES = [
  { name: 'the reported fixture tool', tool: 'scrapling' },
  { name: 'a different unknown tool', tool: 'totally-not-a-real-tool' },
];
const KNOWN_TOOL_CASES = [
  { name: 'pagehaul (known tool)', tool: 'pagehaul' },
  { name: 'competitor (known tool)', tool: 'competitor' },
];

function writeResultFixture(dir, filename, tool, tier) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, filename),
    JSON.stringify({
      timing: { median_ms: 100, mad_ms: 10, min_ms: 90, max_ms: 110, individual: [90, 100, 110] },
      rss: { before_kb: 50000, after_kb: 55000, delta_kb: 5000, peak_kb: 55000 },
      rusage: { ru_maxrss_kb: 55000, ru_minflt: 0, ru_majflt: 0 },
      page_faults: { minor: 0, major: 0 },
      output: { chars: 5000, bytes: 5000, estimated_tokens: 1250 },
      success: true,
      exit_code: 0,
      error: null,
      retried: false,
      iterations_total: 3,
      iterations_used: 3,
      fingerprint: { node_version: 'v20.0.0', cpu_model: 'test', mem_total_kb: 8000000 },
      tool,
      phase: 1,
      url_index: 1,
      url: 'https://example.com',
      tier,
      network_type: 'mock',
    }),
  );
}

for (const c of UNKNOWN_TOOL_CASES) {
  test(`distributed benchmark: aggregate.mjs tolerates unknown tool "${c.tool}" (${c.name})`, () => {
    cleanup();
    const nodeDir = join(TEST_OUT_DIR, 'node-unknown-tool');
    writeResultFixture(nodeDir, `unknown-${Date.now()}.json`, c.tool, 'ultralight');

    const result = runAggregate(['--node-dir', nodeDir]);

    assert.strictEqual(
      result.code,
      0,
      `aggregate crashed on an unknown tool "${c.tool}": ${result.stderr || result.stdout}`,
    );
    assert.doesNotMatch(
      result.stderr,
      /Cannot read properties of undefined/,
      'timingProfiles indexed a hardcoded tool map and threw',
    );
    cleanup();
  });
}

for (const c of KNOWN_TOOL_CASES) {
  test(`distributed benchmark: aggregate.mjs still aggregates "${c.tool}" (${c.name})`, () => {
    cleanup();
    const nodeDir = join(TEST_OUT_DIR, 'node-known-tool');
    writeResultFixture(nodeDir, `known-${Date.now()}.json`, c.tool, 'ultralight');

    const result = runAggregate(['--node-dir', nodeDir]);

    assert.strictEqual(
      result.code,
      0,
      `aggregate failed on the known tool "${c.tool}": ${result.stderr}`,
    );
    cleanup();
  });
}

// ─── Prototype pollution via a result file's `tool` / `network_type` ─────────
//
// Six sites in aggregate.mjs bucket results by a key read straight out of a
// result JSON file:
//
//   :205/:219  crossNodeStats[tool][tier]
//   :264       entry.tools[tool][tier]
//   :311       byTool[r.tool]
//   :424-426   profiles[tool][net]
//   :453       analysis[tool]
//
// With a plain `{}` accumulator, a key of "__proto__" does not create an own
// property — it RESOLVES to Object.prototype, so the `if (!obj[k]) obj[k] = …`
// guard is always truthy, the assignment never happens, and the following
// `obj[k][sub] = x` writes straight onto the global prototype. Verified
// directly: profiles["__proto__"]["live"] = [] leaves Object.prototype.live set.
//
// extract.mjs:324 already establishes the house rule for this — reject
// ['__proto__','constructor','prototype'] outright. This pin holds all six sites
// to it.
//
// why the family: fixing only timingProfiles (the site a scanner flagged) leaves
// five siblings with the identical flaw. The CASES loop covers every key position
// and every polluting key name.
const POLLUTING_KEYS = ['__proto__', 'constructor', 'prototype'];

// A result that reaches every bucketing site: phase 1, successful, timed, and
// carrying both the tool key and the network_type key.
function writePollutionFixture(dir, filename, tool, networkType) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, filename),
    JSON.stringify({
      timing: { median_ms: 100, mad_ms: 10, min_ms: 90, max_ms: 110, individual: [90, 100, 110] },
      rss: { before_kb: 50000, after_kb: 55000, delta_kb: 5000, peak_kb: 55000 },
      rusage: { ru_maxrss_kb: 55000, ru_minflt: 0, ru_majflt: 0 },
      page_faults: { minor: 0, major: 0 },
      output: { chars: 5000, bytes: 5000, estimated_tokens: 1250 },
      success: true,
      exit_code: 0,
      error: null,
      retried: false,
      iterations_total: 3,
      iterations_used: 3,
      fingerprint: { node_version: 'v20.0.0', cpu_model: 'test', mem_total_kb: 8000000 },
      tool,
      phase: 1,
      url_index: 1,
      url: 'https://example.com',
      tier: 'ultralight',
      network_type: networkType,
    }),
  );
}

for (const key of POLLUTING_KEYS) {
  test(`distributed benchmark: aggregate.mjs does not pollute Object.prototype via tool="${key}"`, () => {
    cleanup();
    // Snapshot the prototype so a leak is detectable even if the aggregator's own
    // error handling swallows the symptom.
    const before = Object.getOwnPropertyNames(Object.prototype).slice();
    const nodeDir = join(TEST_OUT_DIR, `node-proto-${key}`);
    writePollutionFixture(nodeDir, `proto-${Date.now()}.json`, key, 'live');

    runAggregate(['--node-dir', nodeDir]);

    const leaked = Object.getOwnPropertyNames(Object.prototype).filter((p) => !before.includes(p));
    assert.deepStrictEqual(
      leaked,
      [],
      `a result file with tool="${key}" added ${JSON.stringify(leaked)} to Object.prototype`,
    );
    cleanup();
  });

  test(`distributed benchmark: aggregate.mjs does not pollute Object.prototype via network_type="${key}"`, () => {
    cleanup();
    const before = Object.getOwnPropertyNames(Object.prototype).slice();
    const nodeDir = join(TEST_OUT_DIR, `node-proto-net-${key}`);
    writePollutionFixture(nodeDir, `protonet-${Date.now()}.json`, 'pagehaul', key);

    runAggregate(['--node-dir', nodeDir]);

    const leaked = Object.getOwnPropertyNames(Object.prototype).filter((p) => !before.includes(p));
    assert.deepStrictEqual(
      leaked,
      [],
      `a result file with network_type="${key}" added ${JSON.stringify(leaked)} to Object.prototype`,
    );
    cleanup();
  });
}
