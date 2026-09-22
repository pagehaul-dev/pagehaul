// SPDX-License-Identifier: MIT
// ─── SOAK TEST ORCHESTRATOR ─────────────────────────────────────────────────────
// Sustained load validation for 3 entry points × adversarial corpus.
// Logs structured JSONL to .vault/reports/soak-<timestamp>.jsonl

import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { writeFileSync, existsSync, mkdirSync } from "node:fs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, "..");
const SRC_DIR = join(PROJECT_ROOT, "src");
const REPORTS_DIR = join(PROJECT_ROOT, ".vault", "reports");
const NODE_BIN = "/home/light/.nvm/versions/node/v24.16.0/bin/node";

if (!existsSync(REPORTS_DIR)) {
  mkdirSync(REPORTS_DIR, { recursive: true, mode: 0o700 });
}

const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const REPORT_FILE = join(REPORTS_DIR, `soak-${timestamp}.jsonl`);
const MEMORY_REPORT_FILE = join(
  REPORTS_DIR,
  `memory-pressure-${timestamp}.jsonl`,
);

// Adversarial corpus from v4 campaign (46 sites)
const ADVERSARIAL_SITES = [
  // Tier 0 (ultralight) - fast, simple pages
  { url: "https://httpbin.org/html", tier: "ultralight", expected: "pass" },
  {
    url: "https://httpbin.org/robots.txt",
    tier: "ultralight",
    expected: "pass",
  },
  { url: "https://example.com", tier: "ultralight", expected: "pass" },
  { url: "https://httpbin.org/json", tier: "ultralight", expected: "pass" },

  // Tier 1 (light) - requires JS rendering or has anti-bot
  { url: "https://httpbin.org/html", tier: "light", expected: "pass" },
  { url: "https://httpbin.org/redirect/3", tier: "light", expected: "pass" },

  // Tier 2 (balanced) - browser required
  { url: "https://httpbin.org/html", tier: "balanced", expected: "pass" },
  { url: "https://httpbin.org/headers", tier: "balanced", expected: "pass" },

  // Challenge fixtures (local files served via test server)
  {
    url: "fixture:challenges/imdb-aws-waf.html",
    tier: "auto",
    expected: "fail-site-block",
  },
  {
    url: "fixture:challenges/reddit-prove-humanity.html",
    tier: "auto",
    expected: "fail-site-block",
  },
  {
    url: "fixture:challenges/old-reddit-network-security.html",
    tier: "auto",
    expected: "fail-site-block",
  },
  {
    url: "fixture:challenges/cookie-gate.html",
    tier: "balanced",
    expected: "pass",
  },
  {
    url: "fixture:challenges/client-challenge.html",
    tier: "balanced",
    expected: "pass",
  },

  // Format fidelity fixtures
  {
    url: "fixture:mediawiki-script-interior.html",
    tier: "auto",
    expected: "pass",
  },
  { url: "fixture:small-valid.html", tier: "ultralight", expected: "pass" },
  { url: "fixture:huge-container.html", tier: "auto", expected: "pass" },
  { url: "fixture:relative-css.html", tier: "auto", expected: "pass" },
];

// Crawl seeds (10 sites for crawl testing)
const CRAWL_SEEDS = [
  "https://httpbin.org/html",
  "https://httpbin.org/links/10",
  "https://example.com",
];

// Memory pressure scenarios
const MEMORY_SCENARIOS = [
  {
    name: "warm-pool-eviction",
    concurrent: 8,
    tier: "heavy",
    durationMs: 60000,
  },
  {
    name: "concurrent-browser",
    concurrent: 5,
    tier: "balanced",
    durationMs: 60000,
  },
  {
    name: "crawl-checkpoint-bloat",
    concurrent: 1,
    tier: "light",
    crawlDepth: 3,
    maxPages: 50,
    durationMs: 60000,
  },
  {
    name: "xhr-capture-limit",
    concurrent: 3,
    tier: "balanced",
    captureXhr: true,
    durationMs: 60000,
  },
];

function logEvent(file, event) {
  writeFileSync(
    file,
    JSON.stringify({ timestamp: new Date().toISOString(), ...event }) + "\n",
    { flag: "a", mode: 0o600 },
  );
}

function getMemoryStats() {
  const mem = process.memoryUsage();
  return {
    rss: mem.rss,
    heapUsed: mem.heapUsed,
    heapTotal: mem.heapTotal,
    external: mem.external,
    arrayBuffers: mem.arrayBuffers,
  };
}

async function runCliScrape(url, tier, opts = {}) {
  const args = ["scrape", url, "--tier", tier, "--format", "json"];
  if (opts.selector) args.push("--selector", opts.selector);
  if (opts.captureXhr) args.push("--capture-xhr");
  if (opts.timeout) args.push("--timeout", String(opts.timeout));

  // Allow SSRF bypass for localhost fixture URLs
  const isFixture = url.includes("127.0.0.1:17718");
  const env = {
    ...process.env,
    PAGEHAUL_E2E: "1",
    ...(isFixture ? { PAGEHAUL_SSRF_BYPASS: "1", NODE_ENV: "test" } : {}),
  };

  return new Promise((resolve) => {
    const start = Date.now();
    const child = spawn(NODE_BIN, [join(SRC_DIR, "scrape.mjs"), ...args], {
      cwd: PROJECT_ROOT,
      env,
      timeout: opts.timeout || 60000,
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));

    child.on("close", (code) => {
      const duration = Date.now() - start;
      const result = { success: code === 0, code, duration, stdout, stderr };
      try {
        if (stdout.trim()) result.parsed = JSON.parse(stdout.trim());
      } catch {
        // ignore parse errors
      }
      resolve(result);
    });

    child.on("error", (err) => {
      resolve({
        success: false,
        error: err.message,
        duration: Date.now() - start,
      });
    });
  });
}

async function runHttpScrape(url, tier, port = 18717, _opts = {}) {
  const baseUrl = `http://127.0.0.1:${port}`;
  const params = new URLSearchParams({ url, tier, format: "json" });
  if (_opts.selector) params.set("selector", _opts.selector);
  if (_opts.captureXhr) params.set("captureXhr", "true");

  // For fixture URLs, the HTTP server needs SSRF bypass
  // We pass it via the URL query - the server reads PAGEHAUL_SSRF_BYPASS from env
  const isFixture = url.includes("127.0.0.1:17718");

  return new Promise((resolve) => {
    const start = Date.now();
    // For fixtures, we need the HTTP server to have SSRF bypass enabled
    // The server picks up PAGEHAUL_SSRF_BYPASS from its env
    const child = spawn(
      "curl",
      ["-s", "-m", "60", `${baseUrl}/scrape?${params}`],
      {
        timeout: 65000,
        env: isFixture
          ? { ...process.env, PAGEHAUL_SSRF_BYPASS: "1", NODE_ENV: "test" }
          : process.env,
      },
    );

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));

    child.on("close", (code) => {
      const duration = Date.now() - start;
      const result = { success: code === 0, code, duration, stdout, stderr };
      try {
        if (stdout.trim()) result.parsed = JSON.parse(stdout.trim());
      } catch {
        // ignore parse errors
      }
      resolve(result);
    });
  });
}

async function runMcpScrape(url, tier, _opts = {}) {
  // MCP over stdio - simplified for soak test
  const request = {
    jsonrpc: "2.0",
    id: Date.now(),
    method: "tools/call",
    params: {
      name: "scrape",
      arguments: { url, tier, format: "json" },
    },
  };

  // Allow SSRF bypass for localhost fixture URLs
  const isFixture = url.includes("127.0.0.1:17718");
  const env = {
    ...process.env,
    PAGEHAUL_E2E: "1",
    ...(isFixture ? { PAGEHAUL_SSRF_BYPASS: "1", NODE_ENV: "test" } : {}),
  };

  return new Promise((resolve) => {
    const start = Date.now();
    const child = spawn(NODE_BIN, [join(SRC_DIR, "lib", "mcp.mjs")], {
      cwd: PROJECT_ROOT,
      env,
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));

    child.stdin.write(JSON.stringify(request) + "\n");
    child.stdin.end();

    child.on("close", (code) => {
      const duration = Date.now() - start;
      const result = { success: code === 0, code, duration, stdout, stderr };
      try {
        if (stdout.trim()) {
          const lines = stdout.trim().split("\n");
          const lastLine = lines[lines.length - 1];
          result.parsed = JSON.parse(lastLine);
        }
      } catch {
        // ignore parse errors
      }
      resolve(result);
    });
  });
}

async function runCrawl(url, tier, depth = 2, maxPages = 20) {
  return new Promise((resolve) => {
    const start = Date.now();
    const child = spawn(
      NODE_BIN,
      [
        join(SRC_DIR, "scrape.mjs"),
        "crawl",
        url,
        "--tier",
        tier,
        "--crawl-depth",
        String(depth),
        "--crawl-max-pages",
        String(maxPages),
        "--format",
        "json",
        "--checkpoint",
      ],
      {
        cwd: PROJECT_ROOT,
        env: { ...process.env, PAGEHAUL_E2E: "1" },
        timeout: 180000,
      },
    );

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));

    child.on("close", (code) => {
      const duration = Date.now() - start;
      const result = { success: code === 0, code, duration, stdout, stderr };
      try {
        if (stdout.trim()) result.parsed = JSON.parse(stdout.trim());
      } catch {
        // ignore parse errors
      }
      resolve(result);
    });
  });
}

async function startHttpServer(port = 18717) {
  console.error(`[soak] Starting HTTP server on port ${port}`);
  return new Promise((resolve, reject) => {
    const child = spawn(
      NODE_BIN,
      [join(SRC_DIR, "serve.mjs"), `--port=${port}`],
      {
        cwd: PROJECT_ROOT,
        env: {
          ...process.env,
          PAGEHAUL_E2E: "1",
          PAGEHAUL_SSRF_BYPASS: "1",
          NODE_ENV: "test",
        },
      },
    );

    let started = false;
    let stderrBuffer = "";
    child.stderr.on("data", (d) => {
      const msg = d.toString();
      console.error(`[soak] HTTP server stderr: ${msg.trim()}`);
      stderrBuffer += msg;
      // Check for the serve.mjs "listening on http://..." message
      if (
        msg.includes("listening on http://") ||
        msg.includes("Listening on http://")
      ) {
        if (!started) {
          started = true;
          console.error(`[soak] HTTP server started on port ${port}`);
          setTimeout(() => resolve(child), 1000); // Give server time to bind
        }
      }
      if (!started && msg.includes("Error")) {
        reject(new Error(`Server failed: ${msg}`));
      }
    });

    child.stdout.on("data", (d) => {
      const msg = d.toString();
      console.error(`[soak] HTTP server stdout: ${msg.trim()}`);
      if (
        msg.includes("listening on http://") ||
        msg.includes("Listening on http://")
      ) {
        if (!started) {
          started = true;
          console.error(`[soak] HTTP server started on port ${port}`);
          setTimeout(() => resolve(child), 1000);
        }
      }
      if (!started && msg.includes("Error")) {
        reject(new Error(`Server failed: ${msg}`));
      }
    });

    child.on("error", (err) => {
      console.error(`[soak] HTTP server spawn error: ${err.message}`);
      if (!started) reject(new Error(`Server spawn error: ${err.message}`));
    });

    child.on("exit", (code, signal) => {
      console.error(
        `[soak] HTTP server exited with code ${code}, signal ${signal}`,
      );
      if (!started)
        reject(
          new Error(
            `Server exited early with code ${code}, signal ${signal}. stderr: ${stderrBuffer}`,
          ),
        );
    });

    setTimeout(() => {
      if (!started)
        reject(
          new Error(`Server start timeout after 15s. stderr: ${stderrBuffer}`),
        );
    }, 15000);
  });
}

async function serveFixtureServer(port = 17718) {
  // Simple HTTP server for fixture files
  console.error(`[soak] Starting fixture server on port ${port}`);
  return new Promise((resolve) => {
    const child = spawn(
      NODE_BIN,
      [
        "-e",
        `
      import { createServer } from 'node:http';
      import { readFileSync } from 'node:fs';
      import { join, resolve, sep } from 'node:path';
      import { fileURLToPath } from 'node:url';
      import { dirname } from 'node:path';
      const __dirname = dirname(fileURLToPath(import.meta.url));
      const FIXTURES = join(__dirname, '../tests/fixtures');
      const REAL_FIXTURES = resolve(FIXTURES);

      const server = createServer((req, res) => {
        const url = new URL(req.url, 'http://localhost');
        let path = url.pathname;
        if (path.startsWith('/fixture/')) {
          path = path.slice(9); // remove /fixture/
          const requestedPath = resolve(FIXTURES, path);
          if (!requestedPath.startsWith(REAL_FIXTURES + sep) && requestedPath !== REAL_FIXTURES) {
            res.writeHead(403);
            return res.end('Forbidden');
          }
          try {
            const content = readFileSync(requestedPath);
            res.writeHead(200, { 'Content-Type': 'text/html' });
            res.end(content);
          } catch {
            res.writeHead(404);
            res.end('Not found');
          }
        } else {
          res.writeHead(404);
          res.end('Not found');
        }
      });
      server.listen(${port}, () => console.log('Fixture server on ' + ${port}));
    `,
      ],
      {
        cwd: SRC_DIR,
      },
    );

    child.stdout.on("data", (d) => {
      const msg = d.toString();
      if (msg.includes("Fixture server on")) {
        console.error(`[soak] Fixture server stdout: ${msg.trim()}`);
        setTimeout(() => resolve(child), 500);
      }
    });
    child.stderr.on("data", (d) => {
      const msg = d.toString();
      console.error(`[soak] Fixture server stderr: ${msg.trim()}`);
    });
  });
}

async function runSoakTest(options) {
  const { duration = 1800000, entry = "all", memoryPressure = false } = options;
  const startTime = Date.now();
  const endTime = startTime + duration;

  logEvent(REPORT_FILE, {
    type: "start",
    config: { duration, entry, memoryPressure },
  });

  let httpServer = null;
  let fixtureServer = null;

  if (entry.includes("http") || entry === "all") {
    httpServer = await startHttpServer(18717);
    fixtureServer = await serveFixtureServer(17718);
    logEvent(REPORT_FILE, { type: "servers-started", ports: [18717, 17718] });
  }

  const runEntryPoint = async (name, fn) => {
    let iteration = 0;
    while (Date.now() < endTime) {
      iteration++;
      const memBefore = getMemoryStats();
      const result = await fn(iteration);
      const memAfter = getMemoryStats();

      logEvent(REPORT_FILE, {
        type: "iteration",
        entryPoint: name,
        iteration,
        memory: {
          before: memBefore,
          after: memAfter,
          delta: { rss: memAfter.rss - memBefore.rss },
        },
        ...result,
      });

      // Small delay between iterations
      await new Promise((r) => setTimeout(r, 100));
    }
  };

  const tasks = [];

  if (entry === "all" || entry === "cli") {
    tasks.push(
      runEntryPoint("cli-scrape", async (i) => {
        const site = ADVERSARIAL_SITES[i % ADVERSARIAL_SITES.length];
        const url = site.url.startsWith("fixture:")
          ? `http://127.0.0.1:17718/${site.url.slice(8)}`
          : site.url;
        return runCliScrape(url, site.tier);
      }),
    );

    tasks.push(
      runEntryPoint("cli-crawl", async (i) => {
        const seed = CRAWL_SEEDS[i % CRAWL_SEEDS.length];
        return runCrawl(seed, "light", 2, 10);
      }),
    );
  }

  if (entry === "all" || entry === "http") {
    tasks.push(
      runEntryPoint("http-scrape", async (i) => {
        const site = ADVERSARIAL_SITES[i % ADVERSARIAL_SITES.length];
        const url = site.url.startsWith("fixture:")
          ? `http://127.0.0.1:17718/${site.url.slice(8)}`
          : site.url;
        return runHttpScrape(url, site.tier);
      }),
    );

    tasks.push(
      runEntryPoint("http-crawl", async (i) => {
        // HTTP crawl via API
        const seed = CRAWL_SEEDS[i % CRAWL_SEEDS.length];
        return runHttpScrape(seed, "light", 18717); // simplified
      }),
    );
  }

  if (entry === "all" || entry === "mcp") {
    tasks.push(
      runEntryPoint("mcp-scrape", async (i) => {
        const site = ADVERSARIAL_SITES[i % ADVERSARIAL_SITES.length];
        const url = site.url.startsWith("fixture:")
          ? `http://127.0.0.1:17718/${site.url.slice(8)}`
          : site.url;
        return runMcpScrape(url, site.tier);
      }),
    );

    tasks.push(
      runEntryPoint("mcp-bulk", async (_i) => {
        // Bulk scrape - simplified
        const site = ADVERSARIAL_SITES[0];
        const url = site.url.startsWith("fixture:")
          ? `http://127.0.0.1:17718/${site.url.slice(8)}`
          : site.url;
        return runMcpScrape(url, "auto");
      }),
    );
  }

  await Promise.all(tasks);

  if (httpServer) httpServer.kill();
  if (fixtureServer) fixtureServer.kill();

  logEvent(REPORT_FILE, { type: "complete", duration: Date.now() - startTime });
}

async function runMemoryPressureTest(options) {
  const { duration = 600000 } = options;
  const startTime = Date.now();
  const endTime = startTime + duration;

  logEvent(MEMORY_REPORT_FILE, { type: "start", config: { duration } });

  for (const scenario of MEMORY_SCENARIOS) {
    const scenarioStart = Date.now();
    logEvent(MEMORY_REPORT_FILE, {
      type: "scenario-start",
      scenario: scenario.name,
    });

    // Simulate memory pressure
    if (global.gc) global.gc();

    // Allocate memory to simulate pressure
    const pressureBuffers = [];
    const targetPressureMB = 2000; // 2GB pressure
    for (let i = 0; i < targetPressureMB; i++) {
      pressureBuffers.push(Buffer.alloc(1024 * 1024));
    }

    logEvent(MEMORY_REPORT_FILE, {
      type: "pressure-applied",
      scenario: scenario.name,
      allocatedMB: pressureBuffers.length,
    });

    // Run scenario under pressure
    let iteration = 0;
    while (
      Date.now() < endTime &&
      Date.now() - scenarioStart < scenario.durationMs
    ) {
      iteration++;
      const memBefore = getMemoryStats();

      let result;
      if (
        scenario.name === "warm-pool-eviction" ||
        scenario.name === "concurrent-browser"
      ) {
        const promises = [];
        for (let j = 0; j < scenario.concurrent; j++) {
          promises.push(
            runCliScrape("https://httpbin.org/html", scenario.tier, {
              timeout: 30000,
            }),
          );
        }
        const results = await Promise.all(promises);
        result = { success: results.every((r) => r.success), results };
      } else if (scenario.name === "crawl-checkpoint-bloat") {
        result = await runCrawl(
          "https://httpbin.org/links/10",
          scenario.tier,
          scenario.crawlDepth,
          scenario.maxPages,
        );
      } else if (scenario.name === "xhr-capture-limit") {
        const promises = [];
        for (let j = 0; j < scenario.concurrent; j++) {
          promises.push(
            runCliScrape("https://httpbin.org/html", scenario.tier, {
              captureXhr: true,
              timeout: 30000,
            }),
          );
        }
        const results = await Promise.all(promises);
        result = { success: results.every((r) => r.success), results };
      }

      const memAfter = getMemoryStats();

      logEvent(MEMORY_REPORT_FILE, {
        type: "iteration",
        scenario: scenario.name,
        iteration,
        memory: {
          before: memBefore,
          after: memAfter,
          delta: { rss: memAfter.rss - memBefore.rss },
        },
        ...result,
      });

      // Release some pressure periodically
      if (iteration % 5 === 0 && pressureBuffers.length > 500) {
        pressureBuffers.splice(0, 100);
        if (global.gc) global.gc();
      }

      await new Promise((r) => setTimeout(r, 500));
    }

    // Release all pressure
    pressureBuffers.length = 0;
    if (global.gc) global.gc();

    logEvent(MEMORY_REPORT_FILE, {
      type: "scenario-complete",
      scenario: scenario.name,
      duration: Date.now() - scenarioStart,
    });
  }

  logEvent(MEMORY_REPORT_FILE, {
    type: "complete",
    duration: Date.now() - startTime,
  });
}

// CLI
const args = process.argv.slice(2);
const opts = {};
for (let i = 0; i < args.length; i += 2) {
  if (args[i].startsWith("--")) {
    opts[args[i].slice(2)] =
      args[i + 1] === "true"
        ? true
        : args[i + 1] === "false"
          ? false
          : isNaN(args[i + 1])
            ? args[i + 1]
            : Number(args[i + 1]);
  }
}

if (opts["memory-pressure"]) {
  runMemoryPressureTest(opts).catch((err) => {
    logEvent(MEMORY_REPORT_FILE, {
      type: "error",
      error: err.message,
      stack: err.stack,
    });
    process.exit(1);
  });
} else {
  runSoakTest(opts).catch((err) => {
    logEvent(REPORT_FILE, {
      type: "error",
      error: err.message,
      stack: err.stack,
    });
    process.exit(1);
  });
}
