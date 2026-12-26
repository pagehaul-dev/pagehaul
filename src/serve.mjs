// SPDX-License-Identifier: MIT
// ─── HTTP SERVER MODE ────────────────────────────────────────────────────────
// Thin entry point — all logic in serve-helpers.mjs (auth, rate limit, semaphore)
// and serve-handlers.mjs (route handlers).
// Usage: node src/serve.mjs [--port=7717] or scrape serve [--port=7717]

import dns from 'node:dns';
// IPv4-first DNS: undici (native fetch) breaks on dual-stack hosts without IPv6.
dns.setDefaultResultOrder('ipv4first');

import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { VERSION } from './lib/version.mjs';
import { createLogger } from './lib/logger.mjs';
import { createTelemetryLogger } from './lib/observability.mjs';
import {
  checkAuth,
  requireRateLimit,
  RATE_MAX,
  _isNonLoopback,
  jsonRes,
  addCors,
  _setAuthRequired,
  resolveBaseUrl,
} from './lib/serve-helpers.mjs';
import {
  handleRoot,
  handleHealth,
  handleScrape,
  handleCrawl,
  handleExtract,
  handleMap,
  handleWatch,
  handleMetrics,
} from './lib/serve-handlers.mjs';
import { TraceContext } from './lib/observability.mjs';
import { sweepSessions, SESSION_SWEEP_INTERVAL_MS } from './lib/session.mjs';
import { saveDomainIntel, loadDomainIntel } from './lib/domain-intel.mjs';
import { redactUrlsInText } from './lib/ssrf.mjs';
import { PagehaulError, PORT_UNAVAILABLE } from './lib/errors.mjs';
import { formatCliError } from './lib/cli-utils.mjs';

// Use OTLP JSONL logger for structured observability (PAGEHAUL_LOG_FORMAT=jsonl)
const logFormat = process.env.PAGEHAUL_LOG_FORMAT || 'text';
const log =
  logFormat === 'jsonl'
    ? createTelemetryLogger({ module: 'serve' })
    : createLogger({ module: 'serve' });

// why `formatCliError(err)` interpolated, not `log.error('...', err)`: the logger's
// second parameter is a CONTEXT OBJECT rendered with JSON.stringify, and
// `Object.keys(new Error(...))` is empty — an Error passed there is silently dropped.
// Measured 2026-10-04: `log.error('unhandled rejection', err)` prints exactly
// `[serve] ERROR: unhandled rejection`, discarding the message, the PagehaulError
// code, the suggestion, and the stack. A server crashing on an unhandled rejection
// told the operator nothing. Interpolating through formatCliError both restores the
// diagnostic and runs it past redactUrlsInText, so a transport error's embedded
// request URL cannot leak into the crash log.
// Populated by startServer() so the module-level unhandledRejection handler can
// invoke the in-flight drain even though shutdown() closes over `server`.
let shutdownRef;

process.on('unhandledRejection', (err) => {
  log.error(`unhandled rejection: ${formatCliError(err)}`);
  process.exitCode = 1;
  // Drain (closeIdleConnections → server.close → browser pools → exit 1) instead of
  // exiting raw, so Chromium and keep-alive sockets are cleaned up first.
  if (shutdownRef) void shutdownRef(1);
});
process.on('uncaughtException', async (err) => {
  log.error(`uncaught exception: ${formatCliError(err)}`);
  // ponytail: crash-fast on unrecoverable state — torn server is worse than a supervised restart
  try {
    const { closeWarmPool } = await import('./lib/browser.mjs');
    await closeWarmPool();
  } catch {
    /* best-effort cleanup */
  }
  process.exit(1);
});

// ─── REQUEST ROUTER ────────────────────────────────────────────────────────

async function handleRequest(req, res) {
  addCors(req, res);

  // Extract W3C trace-context from headers
  const traceContext = TraceContext.extract(req.headers);
  if (traceContext) {
    req.traceId = traceContext.traceId;
    req.spanId = traceContext.spanId;
  } else {
    req.traceId = TraceContext.generateTraceId();
    req.spanId = TraceContext.generateSpanId();
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }
  if (req.method !== 'GET') return jsonRes(res, 405, { ok: false, error: 'Method not allowed' });

  // INC-12: validate Host before any `new URL(req.url, 'http://' + host)`
  // construction — a missing/malformed Host throws TypeError → unhandled 500.
  // Fail closed with 400 instead. Single guard for all three URL-construction
  // sites (/watch, /health deep, /metrics).
  let baseUrl;
  try {
    baseUrl = resolveBaseUrl(req);
  } catch (err) {
    if (err.statusCode === 400) return jsonRes(res, 400, { ok: false, error: err.message });
    throw err;
  }
  req.baseUrl = baseUrl;

  const path = req.url.split('?')[0];

  // SEC: rate limit before auth — prevents brute-force on 401 path
  // Also applies to /health and / to ensure single-count per request (F27)
  if (
    !requireRateLimit(
      req,
      res,
      `Rate limit exceeded — ${RATE_MAX} requests/minute. Try again shortly.`,
    )
  )
    return;

  if (path === '/' || path === '') return handleRoot(req, res);
  if (path === '/health') return handleHealth(req, res);

  if (!checkAuth(req)) {
    return jsonRes(res, 401, { ok: false, error: 'Missing or invalid Authorization header' });
  }

  if (path === '/metrics') return handleMetrics(req, res);

  if (path === '/scrape') return handleScrape(req, res);
  if (path === '/crawl') return handleCrawl(req, res);
  if (path === '/extract') return handleExtract(req, res);
  if (path === '/map') return handleMap(req, res);
  if (path === '/watch') {
    const reqUrl = new URL(req.url, req.baseUrl);
    return handleWatch(req, res, reqUrl);
  }

  jsonRes(res, 404, { ok: false, error: `Unknown endpoint: ${path}` });
}

// ─── SERVER LIFECYCLE ──────────────────────────────────────────────────────

/**
 * Start the HTTP server.
 * @param {Object} [opts] - Server options
 * @param {number} [opts.port=7717] - Port to listen on
 * @param {string} [opts.host='127.0.0.1'] - Bind address (default: localhost-only)
 */
export async function startServer({ port = 7717, host } = {}) {
  host = host || '127.0.0.1';
  // SEC-042: PAGEHAUL_API_KEY required on non-loopback binds. This call only SETS
  // the flag — enforcement is per-request in checkAuth (see the guard in handleRequest),
  // NOT at bind time. So a non-loopback bind with no key starts normally and then
  // 401s every functional route; the warning at bind time below is what tells the
  // operator that is the expected state rather than a broken install.
  _setAuthRequired(_isNonLoopback(host));

  const server = createServer(async (req, res) => {
    try {
      await handleRequest(req, res);
    } catch (err) {
      log.error(`unhandled: ${redactUrlsInText(err.message)}`);
      if (!res.headersSent) jsonRes(res, 500, { ok: false, error: 'Internal server error' });
    }
  });

  server.maxConnections = 100;

  let shuttingDown = false;
  let forceExitTimer = null;
  // Drain budget: how long to wait for in-flight HTTP connections to end before
  // force-closing them. headersTimeout (15s) bounds a stalled request, so this is
  // deliberately far shorter — a hung connection must not block shutdown.
  const DRAIN_TIMEOUT_MS = 5_000;
  const FORCE_EXIT_MS = 10_000;
  const shutdown = async (code = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info('shutting down...');
    try {
      // 1. Stop accepting new connections and reap idle keep-alive sockets first,
      //    so server.close() does not hang on idle sockets awaiting the next request.
      server.closeIdleConnections();
      server.close();
      // Force-exit backstop: if the drain never completes, kill Chromium and exit.
      forceExitTimer = setTimeout(() => {
        try {
          execFileSync(
            'pkill',
            ['-f', 'chromium.*--headless', '-u', String(process.getuid?.() ?? 0)],
            { timeout: 2000, stdio: 'ignore' },
          );
        } catch {
          /* intentionally empty: cleanup error non-fatal */
        }
        process.exit(1);
      }, FORCE_EXIT_MS);
      forceExitTimer.unref();
      // 2. Cooperatively drain in-flight work: wait for all connections to end
      //    (server.close resolves) or the drain timeout, whichever comes first.
      let closed = false;
      await Promise.race([
        new Promise((resolve) =>
          server.once('close', () => {
            closed = true;
            resolve();
          }),
        ),
        new Promise((resolve) => setTimeout(resolve, DRAIN_TIMEOUT_MS)),
      ]);
      const drainTimedOut = !closed;
      // 3. Drain both browser pools, plus the admission circuit-breaker state,
      //    — settled, so one failure does not skip the others.
      try {
        const { closeBrowserPool } = await import('./lib/browser-pool.mjs');
        const { closeWarmPool, triggerShutdown } = await import('./lib/browser.mjs');
        await Promise.allSettled([closeBrowserPool(), closeWarmPool(), triggerShutdown()]);
      } catch {
        /* ponytail: pool may not be initialized */
      }
      // Save domain intelligence before exit (only if persistence enabled)
      if (process.env.PAGEHAUL_DOMAIN_INTEL_PERSIST === '1') {
        try {
          const tenantId = process.env.PAGEHAUL_TENANT_ID || 'default';
          saveDomainIntel({ tenantId });
        } catch {
          /* non-fatal */
        }
      }
      // 4. Only if the drain timed out are connections still open — force-close them.
      if (drainTimedOut) {
        try {
          server.closeAllConnections();
        } catch {
          /* best-effort */
        }
      }
    } catch {
      /* best-effort cleanup; exit regardless */
    } finally {
      // Remove signal listeners so they don't accumulate across restarts (INC-25)
      process.off('SIGTERM', onSigTerm);
      process.off('SIGINT', onSigInt);
      process.off('SIGHUP', onSigHup);
      // Clear the force-exit timer on a clean drain so nothing keeps the loop alive.
      if (forceExitTimer) clearTimeout(forceExitTimer);
      process.exit(code);
    }
  };
  // Expose shutdown to the module-level unhandledRejection handler.
  shutdownRef = shutdown;
  // NOTE: Node passes the signal string as the first argument to process signal
  // handlers, so wrap them to call shutdown() with no args — otherwise
  // `process.exit('SIGTERM')` throws ERR_INVALID_ARG_TYPE and the process exits 1.
  const onSigTerm = () => shutdown();
  const onSigInt = () => shutdown();
  const onSigHup = () => shutdown();
  process.on('SIGTERM', onSigTerm);
  process.on('SIGINT', onSigInt);
  process.on('SIGHUP', onSigHup);

  return new Promise((resolve, reject) => {
    server.headersTimeout = 15_000;
    // keepAliveTimeout strictly below headersTimeout so idle keep-alive sockets are
    // reaped well before a stalled request would hit the request deadline.
    server.keepAliveTimeout = 5_000;
    server.requestTimeout = 120_000;
    // why: a bind failure arrives as an 'error' EVENT, and a server with no
    // 'error' listener rethrows it as an uncaught exception — the process dies
    // with a stack trace instead of the one line an operator needs. EADDRINUSE is
    // the most common first-run failure for `pagehaul serve`.
    //
    // why REJECT and not just log: this promise only settles inside the listen
    // callback, so a listen error left it pending forever. `runServer` awaits it
    // with no local catch, so the CLI would have hung with no output at all.
    // Rejecting routes into the existing sinks — serve.mjs's own .catch and
    // scrape.mjs's main().catch — which format via formatCliError and exit 1.
    let listening = false;
    server.on('error', (err) => {
      if (listening) {
        // post-bind errors (accept/EMFILE) are not startup failures: the promise
        // is already settled, so reject would be a silent no-op. Report, don't die.
        log.error(`[server] ${redactUrlsInText(err.message)}`);
        return;
      }
      reject(
        new PagehaulError(
          PORT_UNAVAILABLE,
          err.code === 'EADDRINUSE'
            ? `port ${port} is already in use`
            : err.code === 'EACCES'
              ? `not permitted to bind ${host}:${port}`
              : redactUrlsInText(err.message || 'server failed to start'),
          {
            cause: err,
            meta: { errno: err.code },
            suggestion:
              err.code === 'EADDRINUSE'
                ? 'Set PAGEHAUL_PORT to use a different port'
                : err.code === 'EACCES'
                  ? 'Bind a port above 1024, or grant the capability'
                  : undefined,
          },
        ),
      );
    });
    // why warn instead of throwing: the request layer already fails closed (checkAuth
    // returns 401), so this is a DIAGNOSTIC, not a guard. Throwing would change the exit
    // code for a configuration that is safe — bind loopback-only, inspect, then set the
    // key. Never stdout: this file shares stdout with MCP JSON-RPC framing.
    if (_isNonLoopback(host) && !process.env.PAGEHAUL_API_KEY) {
      console.error(
        `  ⚠ WARNING: Binding to ${host} with no PAGEHAUL_API_KEY — every endpoint except / and /health will return 401 (SEC-042). Set PAGEHAUL_API_KEY, or bind 127.0.0.1.`,
      );
    }
    server.listen(port, host, () => {
      listening = true;
      const actualPort = server.address().port;
      log.info(`server v${VERSION} listening on http://${host}:${actualPort}`);
      if (host !== '127.0.0.1' && host !== '::1' && host !== 'localhost') {
        console.error(
          `  ⚠ WARNING: Binding to ${host} — traffic is unencrypted. Use a reverse proxy for TLS.`,
        );
      }
      console.error(`  GET http://localhost:${actualPort}/scrape?url=<url>`);
      console.error(`  GET http://localhost:${actualPort}/crawl?url=<url>&depth=2&maxPages=50`);
      console.error(`  GET http://localhost:${actualPort}/extract?url=<url>&extract=<spec>`);
      console.error(`  GET http://localhost:${actualPort}/watch?url=<url>&selector=<css>`);
      console.error(`  GET http://localhost:${actualPort}/health`);
      console.error(`  Ctrl+C to stop`);
      // why: opt-in periodic sweep — PAGEHAUL_SESSION_SWEEP_ENABLE=1 required.
      // Default OFF to prevent accidental deletion of CLI-held sessions.
      // .unref() ensures the timer doesn't keep the process alive on shutdown.
      if (process.env.PAGEHAUL_SESSION_SWEEP_ENABLE === '1') {
        const timer = setInterval(() => {
          try {
            const r = sweepSessions({ log: log.info });
            if (r.swept > 0) log.info(`[session] periodic sweep: ${r.swept} swept`);
          } catch (err) {
            log.warn(`[session] periodic sweep failed: ${redactUrlsInText(err.message)}`);
          }
        }, SESSION_SWEEP_INTERVAL_MS);
        timer.unref();
      }
      // Load domain intelligence if persistence is enabled
      if (process.env.PAGEHAUL_DOMAIN_INTEL_PERSIST === '1') {
        try {
          // Single-tenant server: use default tenant for now
          // Multi-tenant: extract from API key / IP / auth header per-request
          const tenantId = process.env.PAGEHAUL_TENANT_ID || 'default';
          loadDomainIntel({ tenantId });
          log.info(
            `Domain intelligence persistence enabled — loaded from disk (tenant: ${tenantId})`,
          );
        } catch {
          log.warn('Domain intelligence load failed — starting fresh');
        }
      }
      // Periodic domain-intel save (if persistence enabled)
      if (process.env.PAGEHAUL_DOMAIN_INTEL_PERSIST === '1') {
        const tenantId = process.env.PAGEHAUL_TENANT_ID || 'default';
        const persistTimer = setInterval(() => {
          try {
            saveDomainIntel({ tenantId });
          } catch {
            /* non-fatal */
          }
        }, 60_000);
        persistTimer.unref(); // don't keep event loop alive
      }
      server.shutdown = shutdown;
      resolve(server);
    });
  });
}

// ─── EXPORTS (backward compat for tests) ───────────────────────────────────
export { checkAuth, _setAuthRequired } from './lib/serve-helpers.mjs';

// why: handleRequest is the router — CORS, rate limit, auth, then dispatch. It is
// the server's whole access-control path, and it is the one function here with no
// other seam. Exported under its own real name (not a wrapper, not a facade) so
// tests can drive it with duck-typed req/res instead of standing up a socket for
// every case. The suite also proves the createServer -> handleRequest wiring
// through a real listener, so exporting it cannot let the wiring rot untested.
export { handleRequest };

// Parse a CLI argument supporting both --key=value and --key value forms.
// why: only handling `--host=0.0.0.0` silently dropped `--host 0.0.0.0` (passed
// as two argv entries), so the server bound 127.0.0.1 inside the container and
// the health check from outside was refused. Supports --port the same way.
export function parseCliArg(args, key) {
  const prefix = `--${key}=`;
  const eq = args.find((a) => a.startsWith(prefix));
  if (eq) return eq.slice(prefix.length);
  const idx = args.indexOf(`--${key}`);
  if (idx !== -1 && idx + 1 < args.length) return args[idx + 1];
  return undefined;
}

// why: guard prevents startServer from running when imported by scrape.mjs or tests
if (process.argv[1] && process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const portArg = parseCliArg(args, 'port');
  const hostArg = parseCliArg(args, 'host');
  const port =
    portArg !== undefined
      ? Number(portArg)
      : process.env.PAGEHAUL_PORT
        ? Number(process.env.PAGEHAUL_PORT)
        : undefined;
  const host = hostArg !== undefined ? hostArg : process.env.PAGEHAUL_HOST || undefined;
  startServer({ port, host }).catch((err) => {
    // why formatCliError and not err.message: this is a CLI error sink, and
    // reading .message directly drops the code prefix and the suggestion — which
    // is the entire actionable part. Every other fatal path goes through this.
    console.error(`Fatal: ${formatCliError(err)}`);
    process.exit(1);
  });
}
