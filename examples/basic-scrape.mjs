// SPDX-License-Identifier: MIT
// Basic scrape example using the programmatic API.
// Usage: node examples/basic-scrape.mjs <url>

import { autoEscalate, formatOutput, validateUrl } from "../src/lib/index.mjs";

const url = process.argv[2];
if (!url) {
  console.error("Usage: node basic-scrape.mjs <url>");
  process.exit(1);
}

if (!(await validateUrl(url))) {
  console.error("URL blocked by SSRF protection");
  process.exit(1);
}

console.error(`Scraping ${url}...`);
const html = await autoEscalate(url);
const output = await formatOutput(html, url, "markdown");
console.log(output);
