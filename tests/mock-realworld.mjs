// SPDX-License-Identifier: MIT
// Real-world test mock server — fixed port 18932, zero external deps.
// Serves the golden page + failure-mode fixtures used by phases 2-3 (happy path,
// concurrency, circuit breaker, memory).

import { createServer } from "node:http";

const PORT = 18932;
const HOST = "127.0.0.1";

const GOLDEN_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>The Golden Test Page</title>
<meta name="description" content="A structurally rich golden page for PageHaul structural validation">
<meta property="og:title" content="The Golden Test Page">
<meta property="og:description" content="Golden page — headings, paragraphs, code, table, links.">
</head>
<body>
<nav>
<a href="/about">About</a> |
<a href="/docs">Docs</a>
</nav>
<main>
<h1>The Golden Test Page</h1>
<p>This is the first paragraph. It introduces the golden page used by the
real-world test suite to validate structural output: headings, paragraphs,
code blocks, tables, and links.</p>
<h2>Section One: Prose</h2>
<p>This is the second paragraph. Paragraphs should survive markdown conversion
with their inline emphasis intact, such as <strong>bold</strong> and
<em>italic</em> text.</p>
<p>This is the third paragraph. Enough prose has been written to satisfy the
"at least three paragraphs" structural assertion.</p>
<h2>Section Two: Code</h2>
<p>A code block should follow, using pre/code so the markdown formatter emits a
fenced block.</p>
<pre><code>function greet(name) {
  return "Hello, " + name;
}</code></pre>
<h2>Section Three: Data</h2>
<p>A comparison table follows.</p>
<table>
<thead><tr><th>Tier</th><th>Engine</th><th>RAM</th></tr></thead>
<tbody>
<tr><td>ultralight</td><td>impit</td><td>~70MB</td></tr>
<tr><td>light</td><td>fetch</td><td>~10MB</td></tr>
<tr><td>balanced</td><td>chromium</td><td>~250MB</td></tr>
</tbody>
</table>
<h2>Section Four: Links</h2>
<p>Relevant links about scraping:</p>
<ul>
<li><a href="https://developer.mozilla.org/en-US/docs/Web/HTTP">MDN HTTP docs</a></li>
<li><a href="https://en.wikipedia.org/wiki/Web_scraping">Web scraping on Wikipedia</a></li>
<li><a href="https://news.ycombinator.com">Hacker News</a></li>
<li><a href="https://www.example.com/robots.txt">Example robots.txt</a></li>
<li><a href="https://arstechnica.com">Ars Technica</a></li>
<li><a href="/relative-link">A relative link</a></li>
</ul>
</main>
<footer>© 2026 PageHaul Test</footer>
</body>
</html>`;

const CAPTCHA_HTML = `<!DOCTYPE html>
<html><head><title>Security Check</title></head>
<body>
<h1>Prove you are human</h1>
<p>Please solve the captcha to continue browsing.</p>
<div class="g-recaptcha" data-sitekey="TEST_KEY"></div>
<script src="https://www.google.com/recaptcha/api.js" async defer></script>
</body></html>`;

const LOGIN_WALL_HTML = `<!DOCTYPE html>
<html><head><title>Sign in to continue</title></head>
<body>
<h1>Members only</h1>
<p>This content is behind a login wall. Sign in to read the full article.</p>
<form action="/login" method="post">
<label>Email <input type="email" name="email"></label>
<label>Password <input type="password" name="password"></label>
<button type="submit">Sign in</button>
</form>
<p>Subscribe for $5/month to unlock unlimited access.</p>
</body></html>`;

function respond(res, status, contentType, body) {
  res.writeHead(status, { "content-type": contentType });
  res.end(typeof body === "string" ? body : body);
}

const ROUTES = {
  "/static": (req, res) => respond(res, 200, "text/html", GOLDEN_HTML),
  // why: deterministic robots oracle — google/facebook robots.txt fetch fails on
  // this WSL2 box (Node fetch ETIMEDOUT), so --check-robots enforcement can
  // only be verified against a fixture we control. Disallows /static.
  "/robots.txt": (req, res) =>
    respond(res, 200, "text/plain", "User-agent: *\nDisallow: /static\n"),
  // why: deterministic sitemap oracle — external sitemap fetches ride the raw
  // Node fetch path (robots.mjs) which fails on this WSL2 box (V4 finding), so
  // map/MCP-map tests need a fixture we control.
  "/sitemap.xml": (req, res) =>
    respond(
      res,
      200,
      "application/xml",
      `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<url><loc>http://127.0.0.1:18932/static</loc></url>
<url><loc>http://127.0.0.1:18932/about</loc></url>
<url><loc>http://127.0.0.1:18932/docs</loc></url>
</urlset>`,
    ),
  // Phase 3: small valid pages reachable from GOLDEN_HTML links so crawls/checkpoints
  // have real internal targets (about/docs/relative-link would otherwise all 404).
  "/about": (req, res) =>
    respond(
      res,
      200,
      "text/html",
      "<html><head><title>About</title></head><body><h1>About this page</h1><p>About the golden fixture.</p></body></html>",
    ),
  "/docs": (req, res) =>
    respond(
      res,
      200,
      "text/html",
      "<html><head><title>Docs</title></head><body><h1>Docs</h1><p>The docs page of the fixture.</p></body></html>",
    ),
  "/relative-link": (req, res) =>
    respond(
      res,
      200,
      "text/html",
      "<html><head><title>Relative</title></head><body><h1>Relative link</h1><p>Reached via a relative link.</p></body></html>",
    ),
  "/json": (req, res) =>
    respond(
      res,
      200,
      "application/json",
      JSON.stringify({ key: "value", list: [1, 2, 3] }),
    ),
  // why: XHR-capture oracle — inline fetch the harness asserts was captured
  // in --capture-xhr JSON output. Same-origin relative fetch, SSRF-safe.
  // why: golden body, not a stub — the outcome gate (Rule 4/5, browser tier)
  // refuses prose-poor pages, so a bare h1+script fixture can never yield a
  // successful scrape to assert capture against.
  "/xhr": (req, res) =>
    respond(
      res,
      200,
      "text/html",
      GOLDEN_HTML.replace(
        "</body>",
        '<script>fetch("/api/data").then(r=>r.text())</script></body>',
      ),
    ),
  // why: explicit content-length — xhr-capture.mjs fail-closes (skips) on
  // chunked responses, and respond() emits chunked by default.
  "/api/data": (req, res) => {
    const body = JSON.stringify({ fixture: "xhr-capture-ok" });
    res.writeHead(200, {
      "content-type": "application/json",
      "content-length": Buffer.byteLength(body),
    });
    res.end(body);
  },
  // Campaign v2: watch-mode target — body changes every request (timestamp),
  // so two watch polls must produce different content hashes.
  "/time": (req, res) =>
    respond(
      res,
      200,
      "text/html",
      `<!DOCTYPE html><html><head><title>Now</title></head><body><h1>Current time fixture</h1><p id="ts">${Date.now()}</p><p>The time above changes on every request.</p></body></html>`,
    ),
  "/waf": (req, res) =>
    respond(
      res,
      403,
      "text/html",
      "<html><body><h1>403 Forbidden</h1><p>Request denied by firewall.</p></body></html>",
    ),
  "/captcha": (req, res) => respond(res, 200, "text/html", CAPTCHA_HTML),
  "/login-wall": (req, res) => respond(res, 200, "text/html", LOGIN_WALL_HTML),
  // Phase 3 fixtures — concurrency, circuit breaker, memory.
  "/concurrent": (req, res) => {
    const qs = new URL(req.url, `http://${HOST}:${PORT}`);
    const delay = Math.max(0, Number(qs.searchParams.get("delay")) || 0);
    setTimeout(() => respond(res, 200, "text/html", GOLDEN_HTML), delay);
  },
  "/error/500": (req, res) =>
    respond(
      res,
      500,
      "application/json",
      JSON.stringify({ error: "Internal Server Error (fixture)" }),
    ),
  "/huge": (req, res) => {
    const qs = new URL(req.url, `http://${HOST}:${PORT}`);
    const mb = Math.min(
      Math.max(Number(qs.searchParams.get("mb")) || 1, 1),
      16,
    );
    const body =
      "<!DOCTYPE html><html><head><title>Huge fixture</title></head><body><p>pad:</p>" +
      "x".repeat(mb * 1024 * 1024) +
      "</body></html>";
    respond(res, 200, "text/html", body);
  },
  "/": (req, res) => {
    res.writeHead(301, { location: "/static" });
    res.end();
  },
};

const server = createServer((req, res) => {
  const { pathname } = new URL(req.url, `http://${HOST}:${PORT}`);
  const handler = ROUTES[pathname];
  if (handler) handler(req, res);
  else
    respond(
      res,
      404,
      "application/json",
      JSON.stringify({ error: `Not found: ${pathname}` }),
    );
});

server.listen(PORT, HOST, () => {
  console.log(`mock-realworld listening on http://${HOST}:${PORT}`);
  console.log("routes:", Object.keys(ROUTES).join(", "));
});
