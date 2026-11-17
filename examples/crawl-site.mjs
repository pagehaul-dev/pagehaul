// SPDX-License-Identifier: MIT
// Best-first crawl example — discovers and fetches pages across a site.
// Usage: node examples/crawl-site.mjs <seed-url> [max-pages]

import { crawl, validateUrl } from "../src/lib/index.mjs";

const url = process.argv[2];
const maxPages = parseInt(process.argv[3] || "10", 10);

if (!url) {
  console.error("Usage: node crawl-site.mjs <seed-url> [max-pages]");
  process.exit(1);
}

// validateUrl returns false for a blocked target and THROWS on a DNS failure,
// so both arms have to be handled or a bad host prints a raw stack trace.
try {
  if (!(await validateUrl(url))) {
    console.error("URL blocked by SSRF protection");
    process.exit(1);
  }
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

let count = 0;
for await (const result of crawl(url, { maxPages, delay: 1000 })) {
  count++;
  if (result.error) {
    console.error(`[${count}] ERROR ${result.url}: ${result.error}`);
  } else {
    console.error(
      `[${count}] ${result.url} — ${result.html.length} chars, depth ${result.depth}`,
    );
    console.log(
      JSON.stringify({
        url: result.url,
        depth: result.depth,
        links: result.links?.length || 0,
      }),
    );
  }
}

console.error(`\nCrawled ${count} pages.`);
