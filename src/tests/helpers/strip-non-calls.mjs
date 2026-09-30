// SPDX-License-Identifier: MIT
/**
 * Strip comments and blank template-literal bodies from JS source.
 *
 * Shared by every source-scanning pin in tests/ (mock-surface-parity,
 * bare-specifier-mock). It lives here rather than being exported from a pin
 * because importing a test file RUNS its tests — a measured fact the parity
 * pin's own header documents, and one that makes "import the sibling pin to
 * reuse its stripper" a non-starter.
 *
 * Why template bodies and not string bodies: the RED arm in
 * module-mock-negative.test.mjs embeds a whole `mock.module(...)` program inside
 * a template, and `metrics-crawl.test.mjs` carries one inside an `it.skip(...)`
 * string. A call written in either place is not a call — the raw
 * `rg -o "mock\.module\("` census counts 6 of them. String bodies must SURVIVE,
 * because the specifier that classifies a call as project-module lives in one.
 *
 * @param {string} src
 * @returns {string}
 */
export function stripNonCalls(src) {
  let out = '';
  let quote = null;
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const next = src[i + 1];

    if (quote === '`') {
      // Template: drop the body, keep the delimiters.
      if (c === '\\') i += 2;
      else if (c === '`') {
        quote = null;
        out += '`';
        i++;
      } else i++;
      continue;
    }
    if (quote) {
      // String: keep the body — the specifier lives in it.
      if (c === '\\') {
        out += c + (next ?? '');
        i += 2;
        continue;
      }
      out += c;
      if (c === quote) quote = null;
      i++;
      continue;
    }

    if (c === '`') {
      quote = '`';
      out += c;
      i++;
    } else if (c === "'" || c === '"') {
      quote = c;
      out += c;
      i++;
    } else if (c === '/' && next === '/') {
      while (i < src.length && src[i] !== '\n') i++;
    } else if (c === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      out += ' '; // keep a separator so `a/*x*/.b` does not become `a.b`
    } else {
      out += c;
      i++;
    }
  }
  return out;
}
