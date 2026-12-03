// SPDX-License-Identifier: MIT
/**
 * benchmark/drive-crawlee.mjs
 *
 * Drive Crawlee against one URL; emit one JSON measurement object to stdout.
 *
 * Single shot: CheerioCrawler, maxRequestsPerCrawl 1, no link following
 * (the default Crawler would enqueue links and crawl the whole docs tree).
 * Any exception is recorded (ok=false) rather than crashing the harness.
 */
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// Crawlee lives in a throwaway directory outside the project (pure-npm
// constraint: never added to src/package.json), so resolve it by absolute
// path instead of a bare specifier Node would never find from benchmark/.
// Set CRAWLEE_ROOT to that directory; fail loud if unset rather than
// silently importing the wrong module.
const CRAWLEE_ROOT = process.env.CRAWLEE_ROOT;
if (!CRAWLEE_ROOT) {
  throw new Error(
    "CRAWLEE_ROOT env var required (absolute path to the crawlee module dir)",
  );
}
const require = createRequire(import.meta.url);
const CRAWLEE_VERSION = require(join(CRAWLEE_ROOT, "package.json")).version;
const crawlee = await import(
  pathToFileURL(join(CRAWLEE_ROOT, "index.mjs")).href
);
const { CheerioCrawler } = crawlee;
// Silence Crawlee's @apify/log output on stdout so the driver's stdout
// carries exactly one JSON measurement record — nothing else.
crawlee.log.setLevel(crawlee.LogLevel.OFF);

const url = process.argv[2];
const t0 = Date.now();
const record = {
  tool: "crawlee",
  url,
  crawlee_version: CRAWLEE_VERSION,
  ok: false,
  wall_ms: 0,
  body_len: 0,
  text_len: 0,
  error: null,
};

let captured = null;

try {
  const crawler = new CheerioCrawler({
    maxRequestsPerCrawl: 1,
    requestHandlerTimeoutSecs: 30,
    async requestHandler({ request, $, response }) {
      const html = $.root() ? $.root().toString() : "";
      captured = {
        body_len:
          response && response.body != null
            ? Buffer.byteLength(response.body)
            : Buffer.byteLength(html),
        text_len: $.root() ? $.root().text().length : 0,
        markdown_len: $.root() ? $.root().text().length : 0, // CheerioCrawler produces text, not markdown
      };
    },
  });

  await crawler.addRequests([{ url }]);
  await crawler.run();
  record.ok = true;
} catch (exc) {
  record.error = exc?.message ?? String(exc);
}

record.wall_ms = Date.now() - t0;
if (captured) {
  record.body_len = captured.body_len;
  record.text_len = captured.text_len;
  record.markdown_len = captured.markdown_len;
}

process.stdout.write(JSON.stringify(record) + "\n");
