#!/usr/bin/env python3
"""Drive crawl4ai against one URL; emit one JSON measurement object to stdout.

Single shot: launch AsyncWebCrawler, arun the URL, report wall time + markdown
size.  Any exception is recorded (ok=false) rather than crashing the harness.
"""
import asyncio
import hashlib
import json
import sys
import time

try:
    from importlib.metadata import version as _version

    CRAWL4AI_VERSION = _version("crawl4ai")
except Exception:  # pragma: no cover - metadata unavailable
    CRAWL4AI_VERSION = "unknown"


async def main() -> None:
    url = sys.argv[1]
    t0 = time.monotonic()
    record = {"url": url, "crawl4ai_version": CRAWL4AI_VERSION, "error": None}
    try:
        from crawl4ai import AsyncWebCrawler

        async with AsyncWebCrawler() as crawler:
            result = await crawler.arun(url=url)
        wall_ms = int((time.monotonic() - t0) * 1000)
        markdown = getattr(result, "markdown", "") or ""
        record.update(
            {
                "ok": bool(getattr(result, "success", False)),
                "wall_ms": wall_ms,
                "markdown_len": len(markdown),
                "markdown_sha": hashlib.sha256(markdown.encode("utf-8")).hexdigest(),
            }
        )
    except Exception as exc:  # record, never crash the harness
        record.update(
            {
                "ok": False,
                "wall_ms": int((time.monotonic() - t0) * 1000),
                "markdown_len": 0,
                "markdown_sha": "",
                "error": repr(exc),
            }
        )
    json.dump(record, sys.stdout)
    print()


asyncio.run(main())
