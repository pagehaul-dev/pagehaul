# ADR 0003 — Pure npm package; zero non-Node runtime deps shipped

**Status:** Accepted (implemented)
**Date:** 2026-11-20
**Scope:** `src/package.json` (shipped product); benchmark tooling under `/home/light/bench-venvs/` (dev-only, never shipped)

## Context

pagehaul targets $5 VPS, laptops, and Android/Termux with a 2.7 GB RAM minimum. The product must install and run with `npm` only — no Python, no system compiler toolchain assumption, no secondary runtime. Benchmark-side competitor tooling (e.g., a `scrapling` venv) is explicitly dev-only: it compares pagehaul against Crawl4AI/Scrapy/Crawlee for the benchmark audit, never ships to users.

## Decision

**The shipped product is a pure npm package with zero Python or other non-Node runtime dependencies.** `src/package.json` never lists crawl4ai, Scrapy, Crawlee, or any Python tooling. Competitor tooling is installed into throwaway venvs under `/home/light/bench-venvs/` for the benchmark comparison, run against the local fixture server (`http://127.0.0.1:17717`), and deleted after the comparison. Supply-chain installs (pip/npm) verify SHA-256 against an independent source (PyPI registry metadata / lockfile) before execution; never pipe fetched content to an interpreter; download → verify hash → execute.

## Consequences

**Positive:** Zero-install footprint — `npm install pagehaul` works on any Node host; no OOM risk from a second runtime on a 2.7 GB box; no supply-chain surface from unvetted Python packages in the product tree.

**Trade-off:** Competitor benchmarking is a separate operator/dev workflow, not part of `npm install` or `npm test`. The comparison table in `README.md` and `benchmark/.fresh-audit/REPORT.md` carries "not measured — no API key" for Firecrawl (skipped per user direction) and per-tool measured numbers only where a tool was actually run.

**Related gotchas:**
- `init` layout path arithmetic differs between dev tree and packed tarball: `admin-commands.mjs` resolves `scrape.config.json.example` by climbing 3 levels, which lands on the repo root in dev (works by accident) but on `<proj>/node_modules` when packed (fails on 100% of real installs). Pinned by `src/tests/init-packed-layout.test.mjs`, which packs a real tarball via `npm pack` (the defect is precisely what npm ships).

## Related records

- `.vault/CLAUDE.md` — "Pure npm package" hard rule
- `.vault/plans/2026-11-19-clean-room-benchmark-remediation.md` — Task 13 competitor comparison scope (Crawl4AI, Scrapy, Crawlee; Firecrawl skipped)
- `benchmark/aggregate-fresh.mjs` — renders the comparison table with `not measured — <reason>` for unmeasured cells
