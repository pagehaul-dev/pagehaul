# SPDX-License-Identifier: MIT
#!/usr/bin/env python3
"""Drive scrapy against one URL; emit one JSON measurement object to stdout.

Single shot: one URL, no link following, robots.txt disabled, no retries.
Scrapy does not execute JavaScript, so client-rendered pages record the
server-sent shell only — an honest, measurable result.
"""
import json
import sys
import time

from importlib.metadata import version as _version

from scrapy import Spider
from scrapy.crawler import CrawlerProcess
from scrapy.selector import Selector


SCRAPY_VERSION = _version("scrapy")


class SinglePageSpider(Spider):
    name = "pagehaul_bench_single"
    result = None  # set by parse(); read after process.start() returns

    def __init__(self, url=None, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.start_urls = [url] if url else []

    def parse(self, response):
        text = Selector(text=response.text).xpath("string(//body)").get() or ""
        SinglePageSpider.result = {
            "url": response.url,
            "body_len": len(response.body),
            "text_len": len(text),
            "markdown_len": len(text),  # Scrapy produces text; no markdown conversion
        }


def main() -> None:
    url = sys.argv[1]
    t0 = time.monotonic()
    record = {
        "tool": "scrapy",
        "url": url,
        "scrapy_version": SCRAPY_VERSION,
        "ok": False,
        "wall_ms": 0,
        "body_len": 0,
        "text_len": 0,
        "markdown_len": 0,
        "error": None,
    }
    process = CrawlerProcess(
        {
            "ROBOTSTXT_OBEY": False,
            "DOWNLOAD_DELAY": 0,
            "CONCURRENT_REQUESTS": 1,
            "RETRY_ENABLED": False,
            "COOKIES_ENABLED": False,
            "LOG_LEVEL": "ERROR",
        }
    )
    try:
        process.crawl(SinglePageSpider, url=url)
        process.start()  # blocks until the crawl finishes; reactor stops itself
    except Exception as exc:  # pragma: no cover - runner edge cases
        record["error"] = repr(exc)

    record["wall_ms"] = int((time.monotonic() - t0) * 1000)
    if SinglePageSpider.result is not None:
        record.update({"ok": True, **SinglePageSpider.result})
    else:
        record["error"] = "no item returned (spider yielded nothing)"

    json.dump(record, sys.stdout)
    print()


if __name__ == "__main__":
    main()
