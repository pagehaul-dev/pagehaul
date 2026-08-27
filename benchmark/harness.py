#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""
Cross-tool measurement harness for pagehaul vs Scrapling audit (Python side).

Provides child-process isolation, wait4/ru_maxrss peak RSS tracking,
n=7 MAD retry, and safe filename writing.

Usage:
    python3 benchmark/harness.py --help
    python3 benchmark/harness.py --test    # Run trivial self-test
"""

import json
import math
import os
import subprocess
import sys
import time
from pathlib import Path

RESULTS_DIR = Path(__file__).parent / "results"


# ─── CLI ──────────────────────────────────────────────────────────────────────

def main():
    if "--help" in sys.argv or "-h" in sys.argv:
        print("Usage: python3 benchmark/harness.py [options]")
        print("  --help     Show this help")
        print("  --test     Run trivial self-test (sleep 0.1, measure timing + RSS)")
        sys.exit(0)

    if "--test" in sys.argv:
        result = measure_run(["sleep", "0.1"])
        print(json.dumps(result, indent=2))
        sys.exit(0 if result["success"] else 1)


# ─── Measurement ──────────────────────────────────────────────────────────────

def measure_run(command: list[str], timeout: int = 60) -> dict:
    """Spawn child with shell=False, measure via wait4, return measurement dict."""
    start = time.perf_counter()
    try:
        proc = subprocess.Popen(
            command,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        try:
            _stdout, _stderr = proc.communicate(timeout=timeout)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
            elapsed = (time.perf_counter() - start) * 1000
            return {
                "timing": {"wall_ms": round(elapsed), "median_ms": None,
                           "mad_ms": None, "min_ms": None, "max_ms": None,
                           "individual": []},
                "rss": {"before_kb": 0, "after_kb": 0, "delta_kb": 0, "peak_kb": 0},
                "rusage": {"ru_maxrss_kb": 0, "ru_minflt": 0, "ru_majflt": 0},
                "page_faults": {"minor": 0, "major": 0},
                "output": {"chars": 0, "bytes": 0, "estimated_tokens": 0},
                "success": False,
                "exit_code": -1,
                "error": "timeout",
                "stdout_length": 0,
                "stderr_snippet": "",
            }

        # Use os.wait4 to get rusage (peak RSS, page faults)
        # On Linux, os.wait4 returns (pid, status, rusage)
        try:
            _pid, _status, ru = os.wait4(proc.pid, os.WNOHANG | os.WUNTRACED)
        except ChildProcessError:
            # Process already reaped, fall back to proc structure
            ru = None

        elapsed = (time.perf_counter() - start) * 1000
        stdout_bytes = _stdout or b""
        stderr_bytes = _stderr or b""

        # rusage.ru_maxrss is in KB on Linux
        ru_maxrss = getattr(ru, "ru_maxrss", 0) or 0
        ru_minflt = getattr(ru, "ru_minflt", 0) or 0
        ru_majflt = getattr(ru, "ru_majflt", 0) or 0

        return {
            "timing": {
                "wall_ms": round(elapsed),
                "median_ms": None,
                "mad_ms": None,
                "min_ms": None,
                "max_ms": None,
                "individual": [],
            },
            "rss": {
                "before_kb": 0,
                "after_kb": 0,
                "delta_kb": 0,
                "peak_kb": ru_maxrss,
            },
            "rusage": {
                "ru_maxrss_kb": ru_maxrss,
                "ru_minflt": ru_minflt,
                "ru_majflt": ru_majflt,
            },
            "page_faults": {
                "minor": ru_minflt,
                "major": ru_majflt,
            },
            "output": {
                "chars": len(stdout_bytes.decode("utf-8", errors="replace")),
                "bytes": len(stdout_bytes),
                "estimated_tokens": math.ceil(len(stdout_bytes) / 4),
            },
            "success": proc.returncode == 0,
            "exit_code": proc.returncode or -1,
            "error": None,
            "stdout_length": len(stdout_bytes),
            "stderr_snippet": stderr_bytes[:500].decode("utf-8", errors="replace"),
        }

    except FileNotFoundError:
        elapsed = (time.perf_counter() - start) * 1000
        return {
            "timing": {"wall_ms": round(elapsed), "median_ms": None,
                       "mad_ms": None, "min_ms": None, "max_ms": None,
                       "individual": []},
            "rss": {"before_kb": 0, "after_kb": 0, "delta_kb": 0, "peak_kb": 0},
            "rusage": {"ru_maxrss_kb": 0, "ru_minflt": 0, "ru_majflt": 0},
            "page_faults": {"minor": 0, "major": 0},
            "output": {"chars": 0, "bytes": 0, "estimated_tokens": 0},
            "success": False,
            "exit_code": -1,
            "error": f"command not found: {command[0]}",
            "stdout_length": 0,
            "stderr_snippet": "",
        }


# ─── Statistical helpers ──────────────────────────────────────────────────────

def _median(arr: list[float]) -> float:
    s = sorted(arr)
    mid = len(s) // 2
    if len(s) % 2 != 0:
        return s[mid]
    return (s[mid - 1] + s[mid]) / 2


def _mad(arr: list[float]) -> float:
    med = _median(arr)
    deviations = [abs(v - med) for v in arr]
    return _median(deviations)


def bench_run(
    command: list[str],
    iterations: int = 5,
    discard_warmup: int = 1,
    timeout: int = 60,
) -> dict:
    """N iterations, discard warm-up, auto-retry n=7 if MAD gate trips."""
    retried = False
    n = iterations
    results = []

    for _ in range(n):
        results.append(measure_run(command, timeout=timeout))

    # Apply warm-up discard
    measured = results[discard_warmup:]
    timings = [r["timing"]["wall_ms"] for r in measured if r["timing"]["wall_ms"] is not None]

    # MAD retry gate: if MAD=0 or max/median > 3×MAD, retry with n=7
    if len(timings) >= 2:
        med = _median(timings)
        m = _mad(timings)
        max_val = max(timings)
        max_median_ratio = max_val / med if med > 0 else float("inf")
        needs_retry = m == 0 or (med > 0 and max_median_ratio > 3)

        if needs_retry and n < 7:
            retried = True
            n = 7
            results = []
            for _ in range(n):
                results.append(measure_run(command, timeout=timeout))

    # Final stats from warm-up-discarded set
    final_measured = results[discard_warmup:]
    final_timings = [
        r["timing"]["wall_ms"]
        for r in final_measured
        if r["timing"]["wall_ms"] is not None
    ]

    if final_timings:
        med = _median(final_timings)
        m = _mad(final_timings)
        timing_stats = {
            "median_ms": med,
            "mad_ms": m,
            "min_ms": min(final_timings),
            "max_ms": max(final_timings),
        }
    else:
        timing_stats = {"median_ms": 0, "mad_ms": 0, "min_ms": 0, "max_ms": 0}

    # Best RSS across measured runs
    best_rss = max(final_measured or results, key=lambda r: r["rss"]["peak_kb"])
    best_rusage = max(final_measured or results, key=lambda r: r["rusage"]["ru_maxrss_kb"])

    return {
        "timing": {**timing_stats, "individual": final_timings},
        "rss": best_rss["rss"],
        "rusage": best_rusage["rusage"],
        "page_faults": best_rusage["page_faults"],
        "output": best_rss["output"],
        "success": all(r["success"] for r in final_measured),
        "exit_code": best_rss["exit_code"],
        "error": next((r["error"] for r in final_measured if r["error"]), None),
        "retried": retried,
        "iterations_total": n,
        "iterations_used": len(final_measured),
    }


# ─── Safe file writing ────────────────────────────────────────────────────────

def write_result(tool: str, phase: int, url_index: int, mode: str, result: dict) -> str:
    """Write to benchmark/results/ with safe filename scheme."""
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)

    safe_mode = "".join(c if c.isalnum() or c in "._-" else "_" for c in str(mode))
    filename = f"{tool}-phase{phase}-{url_index}-{safe_mode}-{int(time.time() * 1000)}.json"
    filepath = RESULTS_DIR / filename

    # Security: assert path stays under RESULTS_DIR
    resolved = filepath.resolve()
    if not str(resolved).startswith(str(RESULTS_DIR.resolve())):
        raise ValueError(f"Path traversal detected: {filepath} resolves outside {RESULTS_DIR}")

    with open(filepath, "w") as f:
        json.dump(result, f, indent=2)

    return str(filepath)


if __name__ == "__main__":
    main()
