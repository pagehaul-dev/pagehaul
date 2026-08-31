// SPDX-License-Identifier: MIT
import { performance } from 'node:perf_hooks';
const { formatOutput } = await import('./lib/format.mjs');

const sizes = [
  { name: '5KB', words: 1000 },
  { name: '50KB', words: 10000 },
  { name: '200KB', words: 40000 },
  { name: '500KB', words: 100000 },
];

for (const size of sizes) {
  const html = `<html><head><title>Test Article</title></head>
<body><article>
<nav><a href="/home">Home</a><a href="/about">About</a></nav>
<header><h1>Test Article Title</h1><p>By Author Name</p></header>
<main>
${Array.from(
  { length: size.words / 100 },
  (_, i) => `<section><h2>Section ${i + 1}</h2><p>${'word '.repeat(100)}</p></section>`,
).join('\n')}
</main>
<footer><p>Copyright 2026</p></footer>
</article></body></html>`;
  const sizeKB = (Buffer.byteLength(html) / 1024).toFixed(1);

  // Warm up
  await formatOutput(html, 'markdown');

  globalThis.gc?.();
  const before = process.memoryUsage().rss;
  const start = performance.now();
  const result = await formatOutput(html, 'markdown');
  const elapsed = performance.now() - start;
  globalThis.gc?.();
  const after = process.memoryUsage().rss;

  console.log(
    `${size.name.padEnd(6)} HTML (${sizeKB.padStart(7)}KB) → ${(result.length / 1024).toFixed(1).padStart(7)}KB markdown | ${elapsed.toFixed(0).padStart(5)}ms | Δ${((after - before) / 1024 / 1024).toFixed(1)}MB | RSS=${Math.round(after / 1024 / 1024)}MB`,
  );
}
