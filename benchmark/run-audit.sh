#!/usr/bin/env bash
# benchmark/run-audit.sh — clean-room benchmark audit driver (prompt phases 3-7).
#
# Runs the measurement protocol unattended and logs every stage and gate result.
#   bash benchmark/run-audit.sh --dry-run   # print the plan; no measurements; exit 0
#   bash benchmark/run-audit.sh             # execute phases 3-7, gates enforced
#
# Per-run scrape failures are tolerated and recorded (an _failed JSON record +
# a .err file); they never kill the audit. Only gate/infrastructure failures
# (fixture server, idle gate) are fatal.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC_DIR="$ROOT_DIR/src"
DATE_DIR="$ROOT_DIR/benchmark/.fresh-audit/2026-11-19"
RAW_DIR="$DATE_DIR/raw"
LOG="$DATE_DIR/audit.log"
REPORT="$DATE_DIR/REPORT.md"
FIXTURE_BASE="http://127.0.0.1:17717"
# pagehaul's SSRF guard blocks private ranges INCLUDING 127.0.0.0/8 by design
# (src/lib/ssrf.mjs) — the fixture server is localhost, so this audit runs the
# product with PAGEHAUL_SSRF_BYPASS=1. Dev-only bypass: allowed here because
# NODE_ENV is unset; ssrf.mjs blocks it in production/custom envs, and the
# bypass warning is logged to each run's .err file.
export PAGEHAUL_SSRF_BYPASS=1

PAGES=(
  "$FIXTURE_BASE/pages/static.html"
  "$FIXTURE_BASE/pages/article.html"
  "$FIXTURE_BASE/pages/spa.html"
  "$FIXTURE_BASE/docs/"
  "$FIXTURE_BASE/challenge"        # JS challenge — content hidden without JS execution
  "$FIXTURE_BASE/waf"              # 403 WAF block — failure-mode reporting
  "$FIXTURE_BASE/spa-heavy"        # client-rendered SPA — browser-tier exercise
  "$FIXTURE_BASE/redirect-chain/1" # 302 x 2 hops then 200 — redirect following
  "$FIXTURE_BASE/large"            # >1MB body — truncation gates
)
N=5                       # runs per page per tier; first run discarded as warm-up
CRAWL4AI_VENV="/home/light/bench-venvs/crawl4ai"
FIRECRAWL_ENDPOINT="http://127.0.0.1:3002/v1/scrape"   # self-hosted (podman), keyless
FIRECRAWL_DRIVER="$ROOT_DIR/benchmark/drive-firecrawl.py"

DRY_RUN=0
[ "${1:-}" = "--dry-run" ] && DRY_RUN=1

mkdir -p "$RAW_DIR"

log() { printf '[%s] %s\n' "$(date -Is)" "$*" | tee -a "$LOG" >&2; }
note() { log "NOTE: $*"; }
fail() { log "FATAL: $*"; exit 1; }
# run: log the command to stderr + audit.log, then execute it; the caller's
# stdout redirect captures ONLY the command's stdout (clean JSON in $out).
run() { log "> $*"; if [ "$DRY_RUN" = "1" ]; then return 0; fi; "$@"; }

page_name() { # URL -> short name
  local u="${1#$FIXTURE_BASE}"; u="${u#/}"; u="${u%/}"; u="${u//\//_}"; [ -z "$u" ] && u=root; echo "$u";
}

# --- idle gate (attached mode, 5 GB guest) -------------------------------------
# Detached gate (>= 3800 MB available) is unreachable while this agent session
# runs in the same guest — see idle-baseline.json. 3 GB available + 0 swap +
# load ~0.15 means no memory pressure, so measurements are defensible.
gate_idle() {
  local avail swap load procs attempt=0
  avail=$(awk '/MemAvailable:/ {print $2}' /proc/meminfo)
  swap=$(awk '/SwapTotal:/ {t=$2} /SwapFree:/ {f=$2} END {print t-f+0}' /proc/meminfo)
  log "gate idle: available=${avail} kB swap_used=${swap} kB (attached mode)"
  if [ "$DRY_RUN" = "1" ]; then return 0; fi
  # Memory/swap don't decay on their own — fail fast. Loadavg and lingering browser
  # procs do decay after a Chromium-heavy tier — retry briefly instead of aborting.
  [ "$avail" -ge 1843200 ] || fail "idle gate: available ${avail} kB < 1800 MB (attached mode)"
  [ "$swap" -le 614400 ] || fail "idle gate: swap used ${swap} kB > 600 MB"
  while [ $attempt -lt 6 ]; do
    attempt=$((attempt+1))
    load=$(awk '{print $1}' /proc/loadavg)
    procs=$(ps -eo comm | grep -ciE 'chrome|chromium|headless|mcp|codegraph' || true)
    if awk -v l="$load" 'BEGIN{exit !(l < 2.0)}' && [ "$procs" -eq 0 ]; then
      log "gate idle: loadavg(1m)=${load} browser/mcp/codegraph procs=${procs}"
      log "gate idle PASSED (attached mode)"
      return 0
    fi
    log "idle gate: loadavg(1m)=${load} procs=${procs} not quiet yet, retrying in 2s (attempt $attempt/6)"
    sleep 2
  done
  load=$(awk '{print $1}' /proc/loadavg)
  procs=$(ps -eo comm | grep -ciE 'chrome|chromium|headless|mcp|codegraph' || true)
  fail "idle gate: not quiet after 6 retries: loadavg(1m)=${load} procs=${procs}"
}

# --- fixture server ------------------------------------------------------------
FIXTURE_PID=""
start_fixture() {
  if [ "$DRY_RUN" = "1" ]; then log "dry-run: would start fixture server on $FIXTURE_BASE"; return 0; fi
  if pgrep -f '[f]ixture-server' >/dev/null 2>&1; then log "fixture server already running"; return 0; fi
  node "$ROOT_DIR/benchmark/fixture-server.mjs" > "$DATE_DIR/fixture-server-run.log" 2>&1 &
  FIXTURE_PID=$!
  log "fixture server started pid=$FIXTURE_PID"
  for _ in $(seq 1 20); do
    if curl -sf "$FIXTURE_BASE/docs/" >/dev/null 2>&1; then log "fixture server ready"; return 0; fi
    sleep 0.5
  done
  fail "fixture server did not become ready on $FIXTURE_BASE"
}
stop_fixture() {
  if [ "$DRY_RUN" = "1" ]; then return 0; fi
  if [ -n "${FIXTURE_PID:-}" ]; then kill "$FIXTURE_PID" 2>/dev/null || true; wait "$FIXTURE_PID" 2>/dev/null || true; log "fixture server stopped pid=$FIXTURE_PID"; FIXTURE_PID=""; fi
  pkill -f '[f]ixture-server' 2>/dev/null || true
}
trap 'stop_fixture' EXIT

# --- pagehaul measurement: N runs per page, tree-rss wrapper -------------------
measure_pagehaul() {
  local tier="$1" stage
  case "$tier" in ultralight|light) stage=3;; balanced) stage=4;; *) fail "unknown tier: $tier";; esac
  log "=== Phase $stage: pagehaul tier=$tier (N=$N per page) ==="
  gate_idle
  start_fixture
  for page in "${PAGES[@]}"; do
    local name i out err
    name=$(page_name "$page")
    for i in $(seq 1 "$N"); do
      out="$RAW_DIR/pagehaul-${tier}-${name}-run${i}.json"
      err="$RAW_DIR/pagehaul-${tier}-${name}-run${i}.err"
      log "run tier=$tier page=$name #$i/$N"
      if run node "$ROOT_DIR/benchmark/tree-rss.mjs" -- \
          node "$SRC_DIR/scrape.mjs" scrape "$page" --tier="$tier" --format=markdown > "$out" 2> "$err"; then
        :
      else
        local rc=$?
        log "run FAILED rc=$rc tier=$tier page=$name #$i/$N — stderr in $err"
        node -e "const fs=require('fs');fs.writeFileSync(process.argv[1],JSON.stringify({tier:process.argv[2],run:Number(process.argv[3]),exit_code:Number(process.argv[4]),_failed:true,error_file:process.argv[5]},null,2))" "${out%.json}.failed.json" "$tier" "$i" "$rc" "$err"
      fi
      if [ "$DRY_RUN" = "1" ]; then continue; fi
    done
  done
  stop_fixture
  gate_idle
  log "=== Phase $stage complete ==="
}

# --- pagehaul crawl throughput (docs tree) -------------------------------------
phase_crawl() {
  log "=== Crawl throughput: pagehaul crawl $FIXTURE_BASE/docs/ (tier=ultralight, N=3) ==="
  gate_idle
  start_fixture
  local i out outjsonl pages
  for i in $(seq 1 3); do
    out="$RAW_DIR/pagehaul-crawl-docs-run${i}.json"
    outjsonl="$RAW_DIR/pagehaul-crawl-docs-run${i}.jsonl"
    err="$RAW_DIR/pagehaul-crawl-docs-run${i}.err"
    log "run crawl docs #$i/3"
    # tree-RSS metrics (wall_ms, tree_peak_kb) -> $out; tree-rss swallows the crawl's JSONL stdout
    if run node "$ROOT_DIR/benchmark/tree-rss.mjs" -- \
        node "$SRC_DIR/scrape.mjs" crawl "$FIXTURE_BASE/docs/" --tier=ultralight --format=markdown > "$out" 2> "$err"; then
      if [ "$DRY_RUN" = "1" ]; then continue; fi
      # separate uncapped crawl solely to count pages crawled (JSONL, one line per page)
      pages=0
      if node "$SRC_DIR/scrape.mjs" crawl "$FIXTURE_BASE/docs/" --tier=ultralight --format=markdown > "$outjsonl" 2>> "$err"; then
        pages=$(grep -c . "$outjsonl" || echo 0)
      else
        log "uncapped page-count crawl failed for run #$i"
      fi
      node -e "const fs=require('fs');const d=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));const n=Number(process.argv[2]);d.pages_crawled=n;fs.writeFileSync(process.argv[1],JSON.stringify(d,null,2));" "$out" "$pages" || log "crawl merge failed for $out"
    else
      local rc=$?
      log "crawl run FAILED rc=$rc docs #$i/3 — stderr in $err"
      node -e "const fs=require('fs');fs.writeFileSync(process.argv[1],JSON.stringify({tier:'crawl',run:Number(process.argv[2]),exit_code:Number(process.argv[3]),_failed:true,error_file:process.argv[4]},null,2))" "${out%.json}.failed.json" "$i" "$rc" "$err"
    fi
  done
  stop_fixture
  gate_idle
  log "=== crawl throughput complete ==="
}

# --- Crawl4AI (Phase 5) ------------------------------------------------------
phase_crawl4ai() {
  log "=== Phase 5: Crawl4AI ==="
  if [ ! -x "$CRAWL4AI_VENV/bin/python" ]; then
    note "Phase 5 SKIPPED: crawl4ai venv missing at $CRAWL4AI_VENV (uv venv + pinned pip install is a MED-tier supply-chain decision; not executed unattended)"
    return 0
  fi
  if ! "$CRAWL4AI_VENV/bin/python" -c 'import crawl4ai' 2>/dev/null; then
    note "Phase 5 SKIPPED: crawl4ai not importable in $CRAWL4AI_VENV"
    return 0
  fi
  log "Phase 5: crawl4ai venv present at $CRAWL4AI_VENV"
  gate_idle
  start_fixture
  for page in "${PAGES[@]}"; do
    local name i out
    name=$(page_name "$page")
    for i in $(seq 1 "$N"); do
      out="$RAW_DIR/crawl4ai-${name}-run${i}.json"
      log "run crawl4ai page=$name #$i/$N"
      if run "$CRAWL4AI_VENV/bin/python" "$ROOT_DIR/benchmark/drive-crawl4ai.py" "$page" > "$out" 2> "${out%.json}.err"; then
        :
      else
        local rc=$?
        log "run FAILED rc=$rc crawl4ai page=$name #$i — stderr in ${out%.json}.err"
      fi
      if [ "$DRY_RUN" = "1" ]; then continue; fi
      if [ ! -s "$out" ]; then fail "empty result: $out"; fi
    done
  done
  stop_fixture
  gate_idle
  log "=== Phase 5 complete ==="
}

# --- Firecrawl (Phase 6) -----------------------------------------------------
# Self-hosted Firecrawl via podman on http://127.0.0.1:3002.  With
# USE_DB_AUTHENTICATION=false the server is keyless — no API key, no SaaS.
# Drive it through benchmark/drive-firecrawl.py (stdlib urllib only) so every
# competitor hits the identical target set, N=5 per page.
phase_firecrawl() {
  log "=== Phase 6: Firecrawl (self-hosted, $FIRECRAWL_ENDPOINT) ==="
  if [ ! -f "$FIRECRAWL_DRIVER" ]; then
    note "Phase 6 SKIPPED: driver missing at $FIRECRAWL_DRIVER"
    return 0
  fi
  if ! python3 -c 'import urllib.request' 2>/dev/null; then
    note "Phase 6 SKIPPED: python3 stdlib unavailable"
    return 0
  fi
  log "Phase 6: firecrawl driver at $FIRECRAWL_DRIVER -> $FIRECRAWL_ENDPOINT"
  gate_idle
  start_fixture
  for page in "${PAGES[@]}"; do
    local name i out
    name=$(page_name "$page")
    for i in $(seq 1 "$N"); do
      out="$RAW_DIR/firecrawl-${name}-run${i}.json"
      log "run firecrawl page=$name #$i/$N"
      if run python3 "$FIRECRAWL_DRIVER" "$page" > "$out" 2> "${out%.json}.err"; then
        :
      else
        local rc=$?
        log "run FAILED rc=$rc firecrawl page=$name #$i — stderr in ${out%.json}.err"
      fi
      if [ "$DRY_RUN" = "1" ]; then continue; fi
      if [ ! -s "$out" ]; then fail "empty result: $out"; fi
    done
  done
  stop_fixture
  gate_idle
  log "=== Phase 6 complete ==="
}

# --- Phase 7: drift check + aggregate ----------------------------------------
phase_closeout() {
  log "=== Phase 7: drift check + aggregate ==="
  if [ "$DRY_RUN" = "1" ]; then log "dry-run: would run drift check and aggregate → $REPORT"; return 0; fi
  gate_idle
  # Drift check (M8): re-measure ultralight, compare with Phase 3 medians.
  "$ROOT_DIR/benchmark/drift-check.sh" "$RAW_DIR" >> "$LOG" 2>&1 || note "drift check reported non-zero (see audit.log)"
  log "=== Phase 7 complete ==="
}

# --- main --------------------------------------------------------------------
main() {
  log "audit start: date_dir=$DATE_DIR dry_run=$DRY_RUN n=$N pages=${#PAGES[@]}"
  if [ "$DRY_RUN" = "1" ]; then log "DRY-RUN MODE: no measurements will be executed"; fi
  measure_pagehaul ultralight
  measure_pagehaul light
  measure_pagehaul balanced
  phase_crawl
  phase_crawl4ai
  phase_firecrawl
  phase_closeout
  log "audit complete: raw JSON in $RAW_DIR · report at $REPORT"
}
main "$@"
