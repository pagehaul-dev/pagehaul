// SPDX-License-Identifier: MIT
// Structured extraction example — pulls specific fields from a page via CSS selectors.
// Usage: node examples/extract-data.mjs <url> <spec>
//   spec format: field1=selector1|attr1,field2=selector2|attr2
//   Example: 'title=h1|text,price=.price|text,image=img.hero|src'

import { fetchAndExtract, validateUrl } from '../src/lib/index.mjs';

const url = process.argv[2];
const spec = process.argv[3];

if (!url || !spec) {
  console.error('Usage: node extract-data.mjs <url> <spec>');
  console.error('  spec: title=h1|text,price=.price|text');
  process.exit(1);
}

if (!(await validateUrl(url))) {
  console.error('URL blocked by SSRF protection');
  process.exit(1);
}

console.error(`Extracting from ${url}...`);
const result = await fetchAndExtract(url, spec);
console.log(JSON.stringify(result, null, 2));
