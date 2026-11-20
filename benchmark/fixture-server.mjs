#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * benchmark/fixture-server.mjs
 *
 * Minimal static file server for the clean-room audit fixture set.
 * Binds 127.0.0.1:17717 (pinned; never 0.0.0.0 &mdash; pagehaul hard rule:
 * server bind defaults to 127.0.0.1, never 0.0.0.0 without --host).
 * Serves benchmark/fixtures only; no directory traversal, no npm dependencies.
 *
 * Usage: node benchmark/fixture-server.mjs   # Ctrl-C to stop
 */

import { createServer } from "node:http";
import { statSync, readFileSync } from "node:fs";
import { join, extname } from "node:path";

const HOST = "127.0.0.1";
const PORT = 17717;
const ROOT = join(import.meta.dirname, "fixtures");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "application/javascript",
  ".json": "application/json",
  ".txt": "text/plain",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

/** ─── Dynamic endpoints (challenge / WAF / SPA-heavy / redirect / large) ──
 *
 * These are generated inline (no new fixture files) so every benchmark page
 * is served from this one file. Each endpoint exercises a distinct failure
 * mode so the audit can compare speed *and* quality *and* failure handling
 * across pagehaul, Crawl4AI, Scrapy, Crawlee, and Firecrawl on identical
 * targets.
 *
 * /challenge        HTML shell whose main content is hidden behind a
 *                   Turnstile-style JS challenge. Without JS execution only
 *                   the challenge widget is visible (HTTP-tier tools fail
 *                   to see content; browser tiers should surface it).
 * /waf              403 Cloudflare-style block page — tests failure-mode
 *                   reporting (no crash, no silent hang).
 * /spa-heavy        Large client-rendered SPA shell — exercises the browser
 *                   tier and per-page size/quality gates.
 * /redirect-chain   302 × 2 hops then 200 — tests redirect following with
 *                   per-hop SSRF validation.
 * /large            >1MB body — tests the 1MB / 500K truncation gates.
 */

const CHALLENGE_SITEKEY = "pagehaul-bench-challenge-01";

function challengeHtml() {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Security challenge</title>
<style>body{font-family:sans-serif;padding:2rem}.challenge{padding:2rem;border:2px solid #c41e3a;max-width:460px}
#content{display:none;margin-top:1rem;white-space:pre-wrap;line-height:1.5}
.turnstile{border:1px solid #ccc;padding:1rem;margin:1rem 0;background:#fafafa}
#solved{color:#0a8a3e;font-weight:bold}</style></head>
<body>
<h2>Verify you are human</h2>
<div class="challenge" id="challenge">
  <div class="turnstile" data-sitekey="${CHALLENGE_SITEKEY}"></div>
  <button id="verify" onclick="solve()">Verify</button>
</div>
<div id="content">ARTICLE BODY — hidden until challenge solved.
Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.
Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.</div>
<script>
function solve(){document.getElementById('challenge').style.display='none';document.getElementById('content').style.display='block';document.getElementById('solved').textContent='Challenge solved — content revealed.'}
</script>
<div id="solved">—</div>
</body></html>`;
}

function wafHtml() {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Access denied</title>
<style>body{font-family:sans-serif;background:#f6f6f6;padding:2rem;color:#1a1a1a}
.box{border:1px solid #d4d4d4;background:#fff;padding:2rem;max-width:560px}
h1{color:#c41e3a}</style></head>
<body>
<div class="box">
<h1>Access denied</h1>
<p>Cloudflare Ray ID: <code>bench-waf-0000000000000001</code><br>
Your IP <code>127.0.0.1</code> triggered a security rule (WAF managed challenge).</p>
<p>Please complete the verification above to access <code>/waf</code>.</p>
</div>
</body></html>`;
}

function spaHeavyHtml() {
  const filler = Array(40)
    .fill("lorem ipsum dolor sit amet, consectetur adipiscing elit. ")
    .join("");
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>SPA — Heavy</title>
<style>body{font-family:sans-serif;padding:1rem}#root{display:none}
article{line-height:1.6}</style></head>
<body>
<header><h1>Single-Page Application (heavy)</h1><nav><a href="/">Home</a> <a href="/about">About</a></nav></header>
<div id="app">Loading application bundle…</div>
<script>
// Client-rendered main content. Without JS execution only the shell is visible.
(function(){
  const root=document.getElementById('app');
  const content=document.createElement('article');
  content.innerHTML='<h2>Dashboard</h2><p>'+(${JSON.stringify(filler)}).repeat(20)+'</p>';
  root.replaceChildren(content);
})();
</script>
<noscript>JavaScript is required to view this page.</noscript>
</body></html>`;
}

function redirectChainPage(step, total) {
  if (step > total) {
    return {
      status: 200,
      type: "text/html; charset=utf-8",
      body: `<!DOCTYPE html><html><body><h1>Final page reached</h1>
<p>This is hop ${step - 1} of ${total} — redirect chain complete.</p></body></html>`,
    };
  }
  return {
    status: 302,
    type: "text/html; charset=utf-8",
    headers: { Location: `/redirect-chain/${step + 1}` },
    body: `Redirecting to /redirect-chain/${step + 1}…`,
  };
}

/** Handle dynamic endpoints. Returns true if the path was handled, false otherwise. */
function handleDynamic(urlPath, req, res) {
  const m = urlPath.match(/^\/redirect-chain\/(\d+)$/);
  if (m) {
    const page = redirectChainPage(Number(m[1]), 3);
    res.statusCode = page.status;
    res.setHeader("Content-Type", page.type);
    if (page.headers)
      for (const [k, v] of Object.entries(page.headers)) res.setHeader(k, v);
    res.setHeader(
      "Content-Length",
      String(Buffer.byteLength(page.body, "utf8")),
    );
    res.end(page.body);
    return true;
  }
  if (urlPath === "/challenge") {
    const body = challengeHtml();
    res.statusCode = 200;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Content-Length", String(Buffer.byteLength(body, "utf8")));
    res.end(body);
    return true;
  }
  if (urlPath === "/waf") {
    const body = wafHtml();
    res.statusCode = 403;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Content-Length", String(Buffer.byteLength(body, "utf8")));
    res.end(body);
    return true;
  }
  if (urlPath === "/spa-heavy") {
    const body = spaHeavyHtml();
    res.statusCode = 200;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Content-Length", String(Buffer.byteLength(body, "utf8")));
    res.end(body);
    return true;
  }
  if (urlPath === "/large") {
    // ~2 MB of text (>1MB) to exercise truncation gates.
    const line = "0123456789abcdefghijklmnopqrstuvwxyz\n";
    const body = line.repeat(Math.ceil(2_000_000 / line.length));
    res.statusCode = 200;
    res.setHeader("Content-Type", "text/plain");
    res.setHeader("Content-Length", String(Buffer.byteLength(body, "utf8")));
    res.end(body);
    return true;
  }
  return false;
}

/** Resolve a URL path to a file under ROOT, rejecting traversal. Returns null when unsafe. */
function resolveTarget(urlPath) {
  const parts = urlPath.replace(/^\/+/, "").split("/").filter(Boolean);
  if (parts.some((p) => p === ".." || p === ".")) return null;
  return join(ROOT, ...parts);
}

const server = createServer((req, res) => {
  let urlPath;
  try {
    urlPath = new URL(req.url, "http://" + HOST).pathname;
  } catch {
    res.statusCode = 400;
    res.setHeader("Content-Type", "text/plain");
    res.end("bad request");
    return;
  }
  // Dynamic endpoints take precedence over static files so the challenge /
  // WAF / SPA-heavy / redirect-chain / large pages are always served
  // regardless of fixture dir contents.
  if (handleDynamic(urlPath, req, res)) return;

  const target = resolveTarget(urlPath);
  if (!target) {
    res.statusCode = 403;
    res.setHeader("Content-Type", "text/plain");
    res.end("forbidden");
    return;
  }
  let targetFile = target;
  let stat;
  try {
    stat = statSync(target);
  } catch {
    res.statusCode = 404;
    res.setHeader("Content-Type", "text/plain");
    res.end("not found: " + urlPath);
    return;
  }
  // Directory request -> serve index.html inside it.
  if (stat.isDirectory()) {
    targetFile = join(target, "index.html");
    try {
      stat = statSync(targetFile);
    } catch {
      res.statusCode = 404;
      res.setHeader("Content-Type", "text/plain");
      res.end("not found: " + urlPath);
      return;
    }
  }
  if (!stat.isFile()) {
    res.statusCode = 404;
    res.setHeader("Content-Type", "text/plain");
    res.end("not found: " + urlPath);
    return;
  }
  let body;
  try {
    body = readFileSync(targetFile);
  } catch {
    res.statusCode = 404;
    res.setHeader("Content-Type", "text/plain");
    res.end("not found: " + urlPath);
    return;
  }
  res.statusCode = 200;
  res.setHeader(
    "Content-Type",
    TYPES[extname(targetFile)] || "application/octet-stream",
  );
  res.setHeader("Content-Length", String(body.byteLength));
  res.end(body);
});

server.listen(PORT, HOST, () => {
  console.log(
    `fixture server listening on http://${HOST}:${PORT}/ (serving ${ROOT})`,
  );
});
