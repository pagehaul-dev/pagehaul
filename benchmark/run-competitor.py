#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""
Competitor C benchmark runner — iterates mode×URL matrix via harness.

Usage:
    source benchmark/.competitor-env.sh
    python3 benchmark/run-competitor.py --phase=1 --urls=1-10 --modes=Fetcher
"""

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from harness import bench_run, write_result, RESULTS_DIR

URLS_FILE = Path(__file__).parent / "urls-audit.json"


def parse_args():
    args = sys.argv[1:]
    result = {"phase": 1, "urls": "1-10", "modes": "Fetcher"}
    for arg in args:
        if arg.startswith("--phase="):
            result["phase"] = int(arg.split("=", 1)[1])
        elif arg.startswith("--urls="):
            result["urls"] = arg.split("=", 1)[1]
        elif arg.startswith("--modes="):
            result["modes"] = arg.split("=", 1)[1]
        elif arg in ("--help", "-h"):
            print(__doc__)
            sys.exit(0)
    return result


def main():
    opts = parse_args()
    phase = opts["phase"]
    modes = opts["modes"].split(",")

    with open(URLS_FILE) as f:
        urls = json.load(f)

    # Parse URL range
    start_str, end_str = opts["urls"].split("-")
    url_start = int(start_str)
    url_end = int(end_str)
    url_indices = list(range(url_start, url_end + 1))

    print(f"Phase {phase} — Competitor C")
    print(f"URLs: {url_indices}")
    print(f"Modes: {modes}")

    # Check PAGEHAUL_SSRF_BYPASS is not set
    if os.environ.get("PAGEHAUL_SSRF_BYPASS"):
        print("ERROR: PAGEHAUL_SSRF_BYPASS is set — must be unset for audit")
        sys.exit(1)

    total = 0
    errors = 0

    for url_idx in url_indices:
        url_entry = urls[url_idx - 1]  # 0-indexed
        if url_entry is None:
            print(f"  WARN URL index {url_idx} not found, skipping")
            continue

        url = url_entry["url"]
        is_mock = url_entry.get("network_type") == "mock"

        for mode in modes:
            config_key = f"{mode}-{url_idx}"

            # Idempotent: skip if result file exists
            if RESULTS_DIR.exists():
                existing = [f.name for f in RESULTS_DIR.iterdir()]
                skip = any(
                    f.startswith("competitor-phase1-")
                    and f"{url_idx}-{mode}" in f
                    for f in existing
                )
                if skip:
                    print(f"  SKIP {config_key} (result exists)")
                    total += 1
                    continue

            print(f"  RUN  {config_key} ({mode} x URL {url_idx}) ...")

            # Build Competitor C command
            # Use python3 -c to run Competitor C Fetcher
            competitor_code = f"""
import json, sys
from scrapling import Fetcher
f = Fetcher()
r = f.get("{url}")
print(json.dumps({{
    "status": r.status,
    "text_length": len(r.html_content) if hasattr(r, 'html_content') else 0,
    "body_length": len(r.body) if hasattr(r, 'body') else 0,
    "text": str(r.html_content)[:50000] if hasattr(r, 'html_content') else "",
    "body": r.body[:50000] if hasattr(r, 'body') else b"",
    "url": str(r.url) if hasattr(r, 'url') else "{url}",
}}))
"""
            result = bench_run(
                ["python3", "-c", competitor_code],
                iterations=5,
                discard_warmup=1,
                timeout=60,
            )

            # Attach metadata
            result["tool"] = "competitor"
            result["phase"] = phase
            result["url_index"] = url_idx
            result["url"] = url
            result["mode"] = mode
            result["network_type"] = "mock" if is_mock else "live"
            result["content_recall"] = url_entry.get("content_recall")
            result["content_recall_check"] = "deferred_to_aggregate"

            path = write_result("competitor", phase, url_idx, mode, result)
            print(
                f"  DONE {config_key}: "
                f"{result['timing']['median_ms']}ms "
                f"+/-{result['timing']['mad_ms']}ms, "
                f"peak={result['rss']['peak_kb']}KB, "
                f"ok={result['success']}"
            )
            total += 1
            if not result["success"]:
                errors += 1

    print(f"\nTotal: {total} configs, {errors} errors")


if __name__ == "__main__":
    main()
