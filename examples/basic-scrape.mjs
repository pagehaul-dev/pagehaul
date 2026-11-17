// SPDX-License-Identifier: MIT
// Basic scrape example using the programmatic API.
// Usage: node examples/basic-scrape.mjs <url>

import { autoEscalate, formatOutput, validateUrl } from "../src/lib/index.mjs";

const url = process.argv[2];
if (!url) {
  console.error("Usage: node basic-scrape.mjs <url>");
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

console.error(`Scraping ${url}...`);
const html = await autoEscalate(url);
const output = await formatOutput(html, url, "markdown");
console.log(output);
