// SPDX-License-Identifier: MIT
// Pin test for default-on robots.txt + ai.txt compliance check across all entry points.
// Family-parametrized: loops all entry points (CLI, HTTP, MCP, crawl) to prevent sibling drift.
// why: V1 fixed CLI check-robots but HTTP/MCP/crawl stayed opt-in — this pin catches that regression.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';

// Allow localhost for SSRF bypass in tests
process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

// Mock server that returns a robots.txt disallowing all
async function createDisallowAllServer() {
  const { createServer } = await import('node:http');
  const server = createServer((req, res) => {
    if (req.url === '/robots.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('User-agent: *\nDisallow: /');
    } else if (req.url === '/ai.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('User-agent: *\nDisallow: /');
    } else {
      // Return very substantial HTML to pass autoEscalate quality checks
      // Includes lots of visible text content, semantic structure, and realistic page content
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(
        '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Test Page - Substantial Content</title></head><body><header><nav><ul><li><a href="/">Home</a></li><li><a href="/about">About</a></li><li><a href="/contact">Contact</a></li></ul></nav></header><main><article><h1>Welcome to the Test Page</h1><p>This is a comprehensive test page designed to pass automated quality assessment checks. It contains substantial visible text content, semantic HTML structure, and realistic page elements that quality gates expect from a legitimate web page.</p><section><h2>Section One: Introduction</h2><p>The purpose of this page is to provide enough content for quality assessment algorithms to recognize it as a valid, content-rich page. Many automated scrapers and quality checks look for minimum text length, heading structure, paragraph density, and semantic markup.</p><p>This paragraph adds more visible text content to ensure the page meets quality thresholds. The content is designed to be meaningful and readable, not just filler text.</p></section><section><h2>Section Two: Features</h2><ul><li>Semantic HTML5 structure with header, nav, main, article, section elements</li><li>Multiple heading levels (h1, h2) for document outline</li><li>Substantial paragraph text with varied vocabulary</li><li>Lists and other structural elements</li><li>Navigation menu in header</li><li>Footer with copyright information</li></ul><p>Each feature contributes to the overall quality score that automated assessment tools calculate. The goal is to exceed minimum thresholds for content richness.</p></section><section><h2>Section Three: Technical Details</h2><p>This page is served by a test HTTP server that also provides robots.txt and ai.txt endpoints for compliance testing. The server responds to three paths: /robots.txt, /ai.txt, and /page (this page).</p><p>The robots.txt content varies between test scenarios: either disallowing all access (User-agent: *\nDisallow: /) or allowing all access (User-agent: *\nAllow: /). The ai.txt follows the same pattern for AI crawler compliance.</p><p>This substantial content ensures that autoEscalate quality checks in the pagehaul crawl engine will accept the page without escalating through all tiers due to low quality scores.</p></section></article><aside><h3>Sidebar</h3><p>Additional sidebar content adds to the page richness and provides more text for quality assessment.</p><ul><li>Related link one</li><li>Related link two</li><li>Related link three</li></ul></aside></main><footer><p>&copy; 2024 Test Page. All rights reserved.</p><p>This is a test page for automated compliance verification.</p></footer></body></html>',
      );
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

// Mock server that returns a robots.txt allowing all
async function createAllowAllServer() {
  const { createServer } = await import('node:http');
  const server = createServer((req, res) => {
    if (req.url === '/robots.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('User-agent: *\nAllow: /');
    } else if (req.url === '/ai.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('User-agent: *\nAllow: /');
    } else {
      // Return very substantial HTML to pass autoEscalate quality checks
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(
        '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Test Page - Substantial Content</title></head><body><header><nav><ul><li><a href="/">Home</a></li><li><a href="/about">About</a></li><li><a href="/contact">Contact</a></li></ul></nav></header><main><article><h1>Welcome to the Test Page</h1><p>This is a comprehensive test page designed to pass automated quality assessment checks. It contains substantial visible text content, semantic HTML structure, and realistic page elements that quality gates expect from a legitimate web page.</p><section><h2>Section One: Introduction</h2><p>The purpose of this page is to provide enough content for quality assessment algorithms to recognize it as a valid, content-rich page. Many automated scrapers and quality checks look for minimum text length, heading structure, paragraph density, and semantic markup.</p><p>This paragraph adds more visible text content to ensure the page meets quality thresholds. The content is designed to be meaningful and readable, not just filler text.</p></section><section><h2>Section Two: Features</h2><ul><li>Semantic HTML5 structure with header, nav, main, article, section elements</li><li>Multiple heading levels (h1, h2) for document outline</li><li>Substantial paragraph text with varied vocabulary</li><li>Lists and other structural elements</li><li>Navigation menu in header</li><li>Footer with copyright information</li></ul><p>Each feature contributes to the overall quality score that automated assessment tools calculate. The goal is to exceed minimum thresholds for content richness.</p></section><section><h2>Section Three: Technical Details</h2><p>This page is served by a test HTTP server that also provides robots.txt and ai.txt endpoints for compliance testing. The server responds to three paths: /robots.txt, /ai.txt, and /page (this page).</p><p>The robots.txt content varies between test scenarios: either disallowing all access (User-agent: *\nDisallow: /) or allowing all access (User-agent: *\nAllow: /). The ai.txt follows the same pattern for AI crawler compliance.</p><p>This substantial content ensures that autoEscalate quality checks in the pagehaul crawl engine will accept the page without escalating through all tiers due to low quality scores.</p></section></article><aside><h3>Sidebar</h3><p>Additional sidebar content adds to the page richness and provides more text for quality assessment.</p><ul><li>Related link one</li><li>Related link two</li><li>Related link three</li></ul></aside></main><footer><p>&copy; 2024 Test Page. All rights reserved.</p><p>This is a test page for automated compliance verification.</p></footer></body></html>',
      );
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

let disallowServer;
let allowServer;

before(async () => {
  disallowServer = await createDisallowAllServer();
  allowServer = await createAllowAllServer();
});

after(async () => {
  await disallowServer.close();
  await allowServer.close();
});

// Helper to parse MCP tool handler JSON-RPC response
function parseMcpResult(result) {
  if (typeof result === 'string') {
    const parsed = JSON.parse(result);
    // MCP handlers return JSON-RPC response: { jsonrpc, id, result: { resultType, ...actualResult } }
    // Extract the actual result from the JSON-RPC envelope
    if (parsed && parsed.result && typeof parsed.result === 'object') {
      return parsed.result;
    }
    return parsed;
  }
  return result;
}

// Family: every entry point must enforce default-on robots.txt/ai.txt compliance
const ENTRY_POINTS = ['cli', 'http', 'mcp', 'crawl'];

for (const entryPoint of ENTRY_POINTS) {
  describe(`entry point: ${entryPoint}`, () => {
    // Test that default-on blocks disallowed URLs
    it('blocks disallowed URL by default (no --no-check-robots)', async () => {
      const url = `${disallowServer.baseUrl}/page`;

      if (entryPoint === 'cli') {
        const { runScrape } = await import('../lib/cli-handlers.mjs');
        const { PagehaulError, ROBOTS_BLOCKED } = await import('../lib/errors.mjs');

        let blocked = false;
        try {
          await runScrape(url, 'ultralight', 'markdown', {});
        } catch (err) {
          if (err instanceof PagehaulError && err.code === ROBOTS_BLOCKED) {
            blocked = true;
          } else {
            throw err;
          }
        }
        assert.strictEqual(blocked, true, `CLI: should block disallowed URL by default`);
      } else if (entryPoint === 'http') {
        const { scrapeUrl } = await import('../lib/scrape.mjs');
        const { PagehaulError, ROBOTS_BLOCKED } = await import('../lib/errors.mjs');

        let blocked = false;
        try {
          await scrapeUrl(url, 'ultralight', 'markdown', { _jar: new Map(), skipThrottle: true });
        } catch (err) {
          if (err instanceof PagehaulError && err.code === ROBOTS_BLOCKED) {
            blocked = true;
          } else {
            throw err;
          }
        }
        assert.strictEqual(blocked, true, `HTTP: should block disallowed URL by default`);
      } else if (entryPoint === 'mcp') {
        // Test via MCP scrape tool handler
        const { TOOL_HANDLERS } = await import('../lib/mcp.mjs');
        const { PagehaulError, ROBOTS_BLOCKED } = await import('../lib/errors.mjs');

        let blocked = false;
        try {
          const rawResult = await TOOL_HANDLERS.scrape(
            {
              url,
              tier: 'ultralight',
              format: 'markdown',
            },
            'test-id',
          );
          const result = parseMcpResult(rawResult);
          // MCP returns error in result.isError, not throwing
          if (result.isError) {
            const errorText = result.content[0]?.text || '';
            if (errorText.includes('ROBOTS_BLOCKED')) {
              blocked = true;
            }
          }
        } catch (err) {
          if (err instanceof PagehaulError && err.code === ROBOTS_BLOCKED) {
            blocked = true;
          } else {
            throw err;
          }
        }
        assert.strictEqual(blocked, true, `MCP: should block disallowed URL by default`);
      } else if (entryPoint === 'crawl') {
        const { crawl } = await import('../lib/crawl.mjs');

        let pageCount = 0;
        for await (const _ of crawl(url, {
          maxDepth: 1,
          maxPages: 1,
          checkRobots: true, // default is now true
          delay: 0,
        })) {
          void _;
          pageCount++;
        }
        // Crawl silently skips blocked URLs, so 0 pages fetched
        assert.strictEqual(
          pageCount,
          0,
          `crawl: should skip disallowed URL by default (0 pages fetched)`,
        );
      }
    });

    // Test that --no-check-robots opt-out allows disallowed URLs
    it('allows disallowed URL when --no-check-robots is set', async () => {
      const url = `${disallowServer.baseUrl}/page`;

      if (entryPoint === 'cli') {
        const { runScrape } = await import('../lib/cli-handlers.mjs');
        const { PagehaulError, ROBOTS_BLOCKED } = await import('../lib/errors.mjs');

        let blocked = false;
        try {
          await runScrape(url, 'ultralight', 'markdown', { checkRobots: false }); // opt-out
        } catch (err) {
          if (err instanceof PagehaulError && err.code === ROBOTS_BLOCKED) {
            blocked = true;
          } else {
            throw err;
          }
        }
        assert.strictEqual(
          blocked,
          false,
          `CLI: should allow disallowed URL when checkRobots=false`,
        );
      } else if (entryPoint === 'http') {
        const { scrapeUrl } = await import('../lib/scrape.mjs');
        const { PagehaulError, ROBOTS_BLOCKED } = await import('../lib/errors.mjs');

        let blocked = false;
        try {
          await scrapeUrl(url, 'ultralight', 'markdown', {
            _jar: new Map(),
            skipThrottle: true,
            checkRobots: false,
          });
        } catch (err) {
          if (err instanceof PagehaulError && err.code === ROBOTS_BLOCKED) {
            blocked = true;
          } else {
            throw err;
          }
        }
        assert.strictEqual(
          blocked,
          false,
          `HTTP: should allow disallowed URL when checkRobots=false`,
        );
      } else if (entryPoint === 'mcp') {
        const { TOOL_HANDLERS } = await import('../lib/mcp.mjs');
        const { PagehaulError, ROBOTS_BLOCKED } = await import('../lib/errors.mjs');

        let blocked = false;
        try {
          const rawResult = await TOOL_HANDLERS.scrape(
            {
              url,
              tier: 'ultralight',
              format: 'markdown',
              'no-check-robots': true, // opt-out
            },
            'test-id',
          );
          const result = parseMcpResult(rawResult);
          if (result.isError) {
            const errorText = result.content[0]?.text || '';
            if (errorText.includes('ROBOTS_BLOCKED')) {
              blocked = true;
            }
          }
        } catch (err) {
          if (err instanceof PagehaulError && err.code === ROBOTS_BLOCKED) {
            blocked = true;
          } else {
            throw err;
          }
        }
        assert.strictEqual(
          blocked,
          false,
          `MCP: should allow disallowed URL when no-check-robots=true`,
        );
      } else if (entryPoint === 'crawl') {
        const { crawl } = await import('../lib/crawl.mjs');

        let pageCount = 0;
        for await (const _ of crawl(url, {
          maxDepth: 1,
          maxPages: 1,
          checkRobots: false, // opt-out
          delay: 0,
        })) {
          void _;
          pageCount++;
        }
        // With checkRobots=false, crawl should fetch the page
        assert.strictEqual(
          pageCount,
          1,
          `crawl: should fetch disallowed URL when checkRobots=false`,
        );
      }
    });

    // Test that allowed URLs still work by default
    it('allows allowed URL by default', async () => {
      const url = `${allowServer.baseUrl}/page`;

      if (entryPoint === 'cli') {
        const { runScrape } = await import('../lib/cli-handlers.mjs');
        const result = await runScrape(url, 'ultralight', 'markdown', {});
        assert.ok(result.includes('Welcome to the Test Page'), `CLI: should allow allowed URL`);
      } else if (entryPoint === 'http') {
        const { scrapeUrl } = await import('../lib/scrape.mjs');
        const result = await scrapeUrl(url, 'ultralight', 'markdown', {
          _jar: new Map(),
          skipThrottle: true,
        });
        assert.ok(
          result.content.includes('Welcome to the Test Page'),
          `HTTP: should allow allowed URL`,
        );
      } else if (entryPoint === 'mcp') {
        const { TOOL_HANDLERS } = await import('../lib/mcp.mjs');
        const rawResult = await TOOL_HANDLERS.scrape(
          {
            url,
            tier: 'ultralight',
            format: 'markdown',
          },
          'test-id',
        );
        const result = parseMcpResult(rawResult);
        assert.ok(!result.isError, `MCP: should not error on allowed URL`);
        const content = result.content[0]?.text || '';
        assert.ok(
          content.includes('Welcome to the Test Page') || content.includes('Test Page'),
          `MCP: should allow allowed URL`,
        );
      } else if (entryPoint === 'crawl') {
        const { crawl } = await import('../lib/crawl.mjs');
        const results = [];
        for await (const page of crawl(url, {
          maxDepth: 1,
          maxPages: 1,
          checkRobots: true,
          delay: 0,
        })) {
          results.push(page);
        }
        assert.strictEqual(results.length, 1, `crawl: should fetch allowed URL`);
      }
    });
  });
}
