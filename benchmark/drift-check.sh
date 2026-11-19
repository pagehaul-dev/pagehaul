#!/usr/bin/env bash
# benchmark/drift-check.sh — Phase 7 drift check (M8).
#
# Re-measures pagehaul tier=ultralight (N=5 per page) and compares medians
# against the Phase 3 raw measurements already in RAW_DIR.  |Δ median| > 15%
# on wall_ms or tree_peak_kb flags drift for that page.
#
#   bash benchmark/drift-check.sh <RAW_DIR>
#
# Exit 1 if any page drifted (run-audit.sh records it as a note, not a fatal).
set -euo pipefail

RAW_DIR="${1:?usage: drift-check.sh <RAW_DIR>}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC_DIR="$ROOT_DIR/src"
FIXTURE_BASE="http://127.0.0.1:17717"
PAGES=(
  "$FIXTURE_BASE/pages/static.html"
  "$FIXTURE_BASE/pages/article.html"
  "$FIXTURE_BASE/pages/spa.html"
  "$FIXTURE_BASE/docs/"
)
N=5
THRESHOLD_PCT=15
DRIFT_JSON="$RAW_DIR/drift.json"

stat_of() { # file key -> value from the tree-rss JSON record
  node -e "
    try {
      const j=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));
      console.log(j[process.argv[2]]||'NA');
    } catch { console.log('NA'); }
  " "$1" "$2"
}

medians() { # glob pattern -> "wall_ms_median tree_peak_kb_median" (run 1 discarded as warm-up)
  local wall=() tree=() f w t
  for f in $1; do
    [ -f "$f" ] || continue
    run=$(basename "$f" | sed -n 's/.*-run\([0-9]*\)\.json/\1/p')
    [ "$run" = "1" ] && continue  # warm-up run never enters the statistic
    w=$(stat_of "$f" wall_ms); [ "$w" = "NA" ] || wall+=("$w")
    t=$(stat_of "$f" tree_peak_kb); [ "$t" = "NA" ] || tree+=("$t")
  done
  # B1: when all runs fail for a page both arrays are empty -> emit null medians
  # so the comparison loop never interpolates an empty string into JSON.
  if [ "${#wall[@]}" -eq 0 ] || [ "${#tree[@]}" -eq 0 ]; then
    echo "null null"
    return
  fi
  local wm tm
  wm=$(printf '%s\n' "${wall[@]}" | sort -n | awk '{a[NR]=$1} END{print (NR%2)?a[(NR+1)/2]:(a[NR/2]+a[NR/2+1])/2}')
  tm=$(printf '%s\n' "${tree[@]}" | sort -n | awk '{a[NR]=$1} END{print (NR%2)?a[(NR+1)/2]:(a[NR/2]+a[NR/2+1])/2}')
  echo "$wm $tm"
}

page_name() {
  local u="${1#$FIXTURE_BASE}"; u="${u#/}"; u="${u%/}"; u="${u//\//_}"; [ -z "$u" ] && u=root; echo "$u";
}

start_fixture() {
  if pgrep -f '[f]ixture-server' >/dev/null 2>&1; then return 0; fi
  node "$ROOT_DIR/benchmark/fixture-server.mjs" > "$ROOT_DIR/benchmark/.fresh-audit/2026-11-19/fixture-server-drift.log" 2>&1 &
  local pid=$!
  for _ in $(seq 1 20); do
    curl -sf "$FIXTURE_BASE/docs/" >/dev/null 2>&1 && return 0
    sleep 0.5
  done
  kill "$pid" 2>/dev/null || true
  echo "drift-check: fixture server did not become ready" >&2
  exit 1
}
stop_fixture() { pkill -f '[f]ixture-server' 2>/dev/null || true; }
trap stop_fixture EXIT

echo "drift-check: re-measuring pagehaul tier=ultralight (N=$N per page)"
start_fixture
for page in "${PAGES[@]}"; do
  name=$(page_name "$page")
  for i in $(seq 1 "$N"); do
    out="$RAW_DIR/drift-ultralight-${name}-run${i}.json"
    err="$RAW_DIR/drift-ultralight-${name}-run${i}.err"
    if node "$ROOT_DIR/benchmark/tree-rss.mjs" -- \
        node "$SRC_DIR/scrape.mjs" scrape "$page" --tier=ultralight --format=markdown > "$out" 2> "$err"; then
      :
    else
      rc=$?
      echo "drift-check: run FAILED rc=$rc $name #$i — stderr in $err"
      node -e "const fs=require('fs');fs.writeFileSync(process.argv[1],JSON.stringify({tier:'ultralight',run:Number(process.argv[2]),exit_code:Number(process.argv[3]),_failed:true,error_file:process.argv[4]},null,2))" "$out" "$i" "$rc" "$err"
    fi
  done
done
stop_fixture

echo "drift-check: comparing Phase 3 medians vs re-measurement (threshold ${THRESHOLD_PCT}%)"
any_drift=0
pages_json="["
first=1
for page in "${PAGES[@]}"; do
  name=$(page_name "$page")
  old=$(medians "$RAW_DIR/pagehaul-ultralight-${name}-run*.json")
  new=$(medians "$RAW_DIR/drift-ultralight-${name}-run*.json")
  set -- $old; old_wall=${1:-null}; old_tree=${2:-null}
  set -- $new; new_wall=${1:-null}; new_tree=${2:-null}
  # coerce empty / non-numeric medians to the literal JSON null
  [[ "$old_wall" =~ ^[0-9]+(\.[0-9]+)?$ ]] || old_wall=null
  [[ "$old_tree" =~ ^[0-9]+(\.[0-9]+)?$ ]] || old_tree=null
  [[ "$new_wall" =~ ^[0-9]+(\.[0-9]+)?$ ]] || new_wall=null
  [[ "$new_tree" =~ ^[0-9]+(\.[0-9]+)?$ ]] || new_tree=null
  # pct computed only when BOTH operands are non-null positive numbers -> else null
  wall_pct=$(awk -v o="$old_wall" -v n="$new_wall" 'BEGIN{
    if (o=="null"||n=="null"||o<=0||n<=0) print "null";
    else print ((n-o)/o)*100
  }')
  tree_pct=$(awk -v o="$old_tree" -v n="$new_tree" 'BEGIN{
    if (o=="null"||n=="null"||o<=0||n<=0) print "null";
    else print ((n-o)/o)*100
  }')
  drift=$(awk -v w="$wall_pct" -v t="$tree_pct" -v T="$THRESHOLD_PCT" 'BEGIN{
    wa=(w!="null"?(w<0?-w:w):-1);
    ta=(t!="null"?(t<0?-t:t):-1);
    print (wa>T||ta>T)?1:0
  }')
  [ "$drift" = "1" ] && any_drift=1
  echo "drift-check: $name wall_ms ${old_wall}->${new_wall} (${wall_pct}%) tree_peak_kb ${old_tree}->${new_tree} (${tree_pct}%) drift=$drift"
  if [ "$first" = "1" ]; then first=0; else pages_json+=","; fi
  pages_json+=$(printf '{"name":"%s","old_wall_ms":%s,"new_wall_ms":%s,"wall_delta_pct":%s,"old_tree_peak_kb":%s,"new_tree_peak_kb":%s,"tree_delta_pct":%s,"drift":%s}' \
    "$name" "$old_wall" "$new_wall" "$wall_pct" "$old_tree" "$new_tree" "$tree_pct" "$drift")
done
pages_json+="]"

cat > "$DRIFT_JSON" <<EOF
{"threshold_pct":$THRESHOLD_PCT,"any_drift":$any_drift,"pages":$pages_json}
EOF

if [ "$any_drift" = "1" ]; then
  echo "drift-check: DRIFT DETECTED (|Δ median| > ${THRESHOLD_PCT}% on at least one page) — see $DRIFT_JSON"
  exit 1
fi
echo "drift-check: no drift within ${THRESHOLD_PCT}%"
