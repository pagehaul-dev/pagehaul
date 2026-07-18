// SPDX-License-Identifier: MIT
// Shared local HTTP server for tests — zero external dependencies.
// ponytail: stdlib only, no new npm deps.

import { createServer } from 'node:http';

// ─── Response Fixtures ──────────────────────────────────────────────────────

export const FIXTURES = {
  /** Simple static HTML page (Article-like content) */
  staticHtml: `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Test Page</title>
<meta name="description" content="A test page for pagehaul">
<meta property="og:title" content="Test Page OG">
</head>
<body>
<nav><a href="/other">Other</a></nav>
<article>
<h1>Hello World</h1>
<p>This is a test page with <strong>formatted</strong> content.</p>
<ul><li>Item 1</li><li>Item 2</li></ul>
<a href="https://example.com/link">Example Link</a>
</article>
<footer>© 2026 Test</footer>
</body>
</html>`,

  /** Page with JS-rendered content (simulates SPA shell) */
  jsRendered: `<!DOCTYPE html>
<html><head><title>SPA Test</title></head>
<body>
<div id="app"><noscript>Enable JavaScript</noscript></div>
<script>document.getElementById('app').innerHTML='<h1>Dynamic Content</h1><p>Loaded via JS</p>';</script>
</body></html>`,

  /** Page with dangerous tags (for cleanHtml/adversarial testing) */
  dangerousHtml: `<!DOCTYPE html>
<html><head><title>Dangerous</title></head>
<body>
<h1>Safe Content</h1>
<script>alert('xss')</script>
<style>body{display:none}</style>
<noscript>Enable JS</noscript>
<iframe src="https://evil.com"></iframe>
<object data="evil.swf"></object>
<embed src="evil.swf">
<img src="x" onerror="alert('xss')">
<a href="javascript:alert('xss')">Click</a>
<p onclick="alert('xss')">Text</p>
</body></html>`,

  /** Minimal valid HTML */
  minimalHtml: `<!DOCTYPE html>
<html><head><title>Minimal</title></head>
<body><p>Minimal content</p></body></html>`,

  /** HTML with tables */
  tableHtml: `<!DOCTYPE html>
<html><head><title>Tables</title></head>
<body>
<table><thead><tr><th>Name</th><th>Value</th></tr></thead>
<tbody><tr><td>Alpha</td><td>1</td></tr><tr><td>Beta</td><td>2</td></tr></tbody></table>
</body></html>`,

  /** HTML with metadata/structured data */
  metadataHtml: `<!DOCTYPE html>
<html><head>
<title>Metadata Page</title>
<meta name="description" content="Page description">
<meta property="og:title" content="OG Title">
<meta property="og:description" content="OG Description">
<meta name="twitter:card" content="summary">
<script type="application/ld+json">{"@type":"WebPage","name":"Metadata Page"}</script>
</head><body><p>Content</p></body></html>`,

  /** Large page (for resource exhaustion testing) */
  largeHtml(sizeKb = 100) {
    const chunk = '<p>' + 'A'.repeat(1024) + '</p>';
    const chunks = Math.ceil(sizeKb);
    return `<!DOCTYPE html><html><head><title>Large</title></head><body>${chunk.repeat(chunks)}</body></html>`;
  },

  /** Deeply nested HTML */
  deepHtml(depth = 50) {
    let html = '<p>Innermost</p>';
    for (let i = 0; i < depth; i++) {
      html = `<div class="level-${i}">${html}</div>`;
    }
    return `<!DOCTYPE html><html><head><title>Deep</title></head><body>${html}</body></html>`;
  },
};

// ─── Route Definitions ──────────────────────────────────────────────────────

const DEFAULT_ROUTES = {
  '/': (req, res) => respond(res, 200, 'text/html', FIXTURES.staticHtml),
  '/html': (req, res) => respond(res, 200, 'text/html', FIXTURES.staticHtml),
  '/minimal': (req, res) => respond(res, 200, 'text/html', FIXTURES.minimalHtml),
  '/js-rendered': (req, res) => respond(res, 200, 'text/html', FIXTURES.jsRendered),
  '/dangerous': (req, res) => respond(res, 200, 'text/html', FIXTURES.dangerousHtml),
  '/tables': (req, res) => respond(res, 200, 'text/html', FIXTURES.tableHtml),
  '/metadata': (req, res) => respond(res, 200, 'text/html', FIXTURES.metadataHtml),
  '/text': (req, res) => respond(res, 200, 'text/plain', 'Plain text content here'),
  '/json': (req, res) => respond(res, 200, 'application/json', '{"key":"value"}'),
  '/binary': (req, res) =>
    respond(res, 200, 'application/octet-stream', Buffer.from([0x00, 0x01, 0x02])),
  '/image': (req, res) => respond(res, 200, 'image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47])),
  '/pdf': (req, res) => respond(res, 200, 'application/pdf', '%PDF-1.4 fake'),
  '/markdown': (req, res) => respond(res, 200, 'text/markdown', '# Hello\n\nMarkdown content'),
  '/xml': (req, res) => respond(res, 200, 'application/xml', '<?xml version="1.0"?><root/>'),
  '/empty': (req, res) => respond(res, 200, 'text/html', ''),
  '/404': (req, res) => respond(res, 404, 'text/html', '<h1>Not Found</h1>'),
  '/500': (req, res) => respond(res, 500, 'text/html', '<h1>Server Error</h1>'),
  '/503': (req, res) => respond(res, 503, 'text/html', '<h1>Service Unavailable</h1>'),
  '/headers': (req, res) => {
    const headers = Object.fromEntries(Object.entries(req.headers));
    respond(res, 200, 'application/json', JSON.stringify(headers));
  },
  '/user-agent': (req, res) => {
    respond(
      res,
      200,
      'application/json',
      JSON.stringify({ 'user-agent': req.headers['user-agent'] || '' }),
    );
  },
  '/redirect-1': (req, res) => {
    res.writeHead(302, { location: '/redirect-2' });
    res.end();
  },
  '/redirect-2': (req, res) => {
    res.writeHead(302, { location: '/html' });
    res.end();
  },
  '/redirect-loop-a': (req, res) => {
    res.writeHead(302, { location: '/redirect-loop-b' });
    res.end();
  },
  '/redirect-loop-b': (req, res) => {
    res.writeHead(302, { location: '/redirect-loop-a' });
    res.end();
  },
  '/redirect-ssrf': (req, res) => {
    res.writeHead(302, { location: 'http://127.0.0.1/admin' });
    res.end();
  },
  '/slow': (req, res) => {
    setTimeout(() => respond(res, 200, 'text/html', FIXTURES.staticHtml), 2000);
  },
  '/delay-5': (req, res) => {
    setTimeout(() => respond(res, 200, 'text/html', FIXTURES.staticHtml), 5000);
  },
};

// ─── Rate Limiter ───────────────────────────────────────────────────────────

let _rateLimitCount = 0;
const RATE_LIMIT_MAX = 5;

// ─── Server Factory ─────────────────────────────────────────────────────────

/**
 * Create a local mock HTTP server.
 * @param {object} [opts] - Options
 * @param {object} [opts.routes] - Additional route handlers (merged with defaults)
 * @param {string} [opts.prefix] - URL path prefix for all routes
 * @returns {Promise<{url: string, close: () => Promise<void>, server: import('node:http').Server}>}
 */
export async function createMockServer(opts = {}) {
  const routes = { ...DEFAULT_ROUTES, ...opts.routes };
  const prefix = opts.prefix || '';

  // Rate limit counter per server instance
  let rateLimitCount = 0;

  const server = createServer((req, res) => {
    const url = new URL(req.url, `http://localhost`);
    const path = prefix + url.pathname;

    // Rate limiting endpoint
    if (path === '/rate-limited') {
      rateLimitCount++;
      if (rateLimitCount > RATE_LIMIT_MAX) {
        res.writeHead(429, { 'retry-after': '1' });
        res.end('Too Many Requests');
        return;
      }
    }

    const handler = routes[path] || routes[url.pathname];
    if (handler) {
      handler(req, res);
    } else {
      respond(res, 404, 'application/json', JSON.stringify({ error: `Not found: ${path}` }));
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  const { port } = server.address();
  const url = `http://127.0.0.1:${port}`;

  return {
    url,
    server,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function respond(res, status, contentType, body) {
  res.writeHead(status, { 'content-type': contentType });
  res.end(typeof body === 'string' ? body : body);
}
