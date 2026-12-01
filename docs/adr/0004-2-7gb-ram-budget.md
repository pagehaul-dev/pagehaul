# ADR 0004 — 2.7 GB RAM budget with graceful degradation

**Status:** Accepted (implemented)
**Date:** 2026-11-20
**Scope:** Browser tier admission, warm pool, readability worker, crawl checkpoint, bulk scrape, tier escalation

## Context

pagehaul runs on $5 VPS instances, laptops, and Android/Termux with a 2.7 GB RAM minimum. Chromium launch costs ~200 MB per instance; a readability worker can balloon on large pages; an unbounded crawl checkpoint file can reach 30 MB+. No feature is worth an OOM kill on the target host.

## Decision

**Enforce a 2.7 GB RAM budget through layered limits and graceful degradation:**

- `MEMORY_PRESSURE_RSS_THRESHOLD = 0.95` in `src/lib/constants.mjs` — browser-tier admission gated on `canAdmitBrowser()` hysteresis (90% / 95% RSS, recover at 85%). When a learned tier is browser but admission fails, record `memory-pressure-skip` with `penalize: false` — the domain is not failing, local RAM is.
- Browser tiers get **1 retry** (Chromium ~200 MB per launch); HTTP tiers (ultralight/light) get **2 retries** (fast, cheap).
- Warm-pool TTL sweep every 15 s force-kills entries past TTL; under memory pressure the warm pool is drained immediately. Warm-pool take-ownership (`_getWarmBrowser` removes the entry on retrieval) so two concurrent scrapes never share a browser; never return a warm browser to the pool on the error path — kill and untrack it.
- Readability worker capped at 128 MB via `resourceLimits: { maxOldGenerationSizeMb: 128 }` — **not** `execArgv: ['--max-old-space-size=128']`, which Node >= 24 rejects synchronously with `ERR_WORKER_INVALID_EXEC_ARGV` in a worker's execArgv.
- Crawl checkpoint: `MAX_CHECKPOINT_QUEUE = 20_000` entries; `MAX_CHECKPOINT_FILE_SIZE` hard byte limit (prevents 30 MB+ checkpoint files).
- Bulk scrape: sequential with a 2-slot semaphore, `MAX_BULK_URLS = 5`, `MAX_BULK_TIMEOUT_MS = 120_000`, per-URL cookie jar (`_jar: new Map()`).
- Graceful degradation: `autoEscalate` returns the best HTTP-tier result under memory pressure instead of throwing `TIER_EXCEEDED`.

## Consequences

**Positive:** Predictable memory footprint on the smallest target host; OOM scenarios degrade gracefully rather than crashing; no leaked connection pools (ProxyAgent LRU capped at 5 per proxy URL with `.close()` on eviction).

**Trade-off:** Under memory pressure, browser-tier quality (JS rendering, fingerprint coherence) is sacrificed for an HTTP-tier result — the caller gets a degraded-but-valid result, not an error.

**Related gotchas:**
- Warm-pool cleanup on CLI exit: `closeWarmPool()` must be called after single-scrape stdout write (the 30 s TTL eviction only fires on the next `_getWarmBrowser` call, which never happens for a single scrape).
- `execArgv` cannot cap a worker thread's heap — use `resourceLimits` instead.
- Module RSS baseline ~80.5 MB (~3% of the 2.7 GB budget) measured 2026-08-26.

## Related records

- Internal config — "Memory: 2.7 GB RAM budget" hard rule
- `src/lib/constants.mjs` — `MEMORY_PRESSURE_RSS_THRESHOLD`, `normalizeTimeout` (100 ms floor, 120 s clamp, 15 s fallback)
- `src/tests/browser-scratch-lifetime.test.mjs` — warm-pool kill-path pin (7 paths)
- `src/tests/warm-pool-health.test.mjs` — warm-pool page-count retirement pin
