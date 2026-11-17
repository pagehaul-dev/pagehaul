// SPDX-License-Identifier: MIT
// Structured extraction example — pulls specific fields from a page via CSS selectors.
// Usage: node examples/extract-data.mjs <url> <spec>
//   spec format: field1=selector1|attr1,field2=selector2|attr2
//   Example: 'title=h1|text,price=.price|text,image=img.hero|src'

import { fetchAndExtract, validateUrl } from "../src/lib/index.mjs";

const url = process.argv[2];
const spec = process.argv[3];

if (!url || !spec) {
  console.error("Usage: node extract-data.mjs <url> <spec>");
  console.error("  spec: title=h1|text,price=.price|text");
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

console.error(`Extracting from ${url}...`);
const result = await fetchAndExtract(url, spec);
console.log(JSON.stringify(result, null, 2));
