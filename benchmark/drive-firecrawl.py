# SPDX-License-Identifier: MIT
#!/usr/bin/env python3
"""Drive self-hosted Firecrawl against one URL; emit one JSON measurement object to stdout.

Single shot: POST to the self-hosted Firecrawl API at http://127.0.0.1:3002/v1/scrape.
With USE_DB_AUTHENTICATION=false the self-hosted server is keyless, so no
Authorization header is sent. Reports wall time + markdown size. Any exception
is recorded (ok=false) rather than crashing the harness.
"""
import hashlib
import json
import sys
import time
import urllib.error
import urllib.request

FIRECRAWL_ENDPOINT = "http://127.0.0.1:3002/v1/scrape"
FIRECRAWL_VERSION = "self-hosted"


def main() -> None:
    url = sys.argv[1]
    t0 = time.monotonic()
    record = {
        "url": url,
        "firecrawl_version": FIRECRAWL_VERSION,
        "ok": False,
        "wall_ms": 0,
        "markdown_len": 0,
        "markdown_sha": "",
        "error": None,
    }
    try:
        body = json.dumps({"url": url, "formats": ["markdown"]}).encode("utf-8")
        req = urllib.request.Request(
            FIRECRAWL_ENDPOINT,
            data=body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=60) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        wall_ms = int((time.monotonic() - t0) * 1000)
        ok = bool(payload.get("success", False))
        data = payload.get("data") or {}
        markdown = data.get("markdown", "") or ""
        record.update({
            "ok": ok,
            "wall_ms": wall_ms,
            "markdown_len": len(markdown),
            "markdown_sha": hashlib.sha256(markdown.encode("utf-8")).hexdigest(),
        })
        if not ok:
            record["error"] = payload.get("error", "firecrawl reported success=false")
    except Exception as exc:  # record, never crash the harness
        record.update({
            "ok": False,
            "wall_ms": int((time.monotonic() - t0) * 1000),
            "markdown_len": 0,
            "markdown_sha": "",
            "error": repr(exc),
        })
    json.dump(record, sys.stdout)
    print()


if __name__ == "__main__":
    main()
