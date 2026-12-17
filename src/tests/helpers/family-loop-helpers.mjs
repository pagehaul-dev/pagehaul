// SPDX-License-Identifier: MIT
// Consolidated test helpers for family-parametrized pin tests and PII filter tests.
// Used by: fetch-abort-timeout.test.mjs, robots-fetch-path.test.mjs, and new compliance tests.

// Entry point identifiers for family-loop tests across all entry points (CLI, HTTP, MCP, crawl)
export const ENTRY_POINTS = ['cli', 'http', 'mcp', 'crawl'];

// Fetch implementation identifiers for family-loop tests across all HTTP tiers
export const FETCH_IMPLS = ['fetchUltraLight', 'fetchLight', 'fetchBalanced', 'fetchHeavy'];

// Tier string identifiers for family-loop tests across all tiers including auto
export const TIER_STRINGS = ['ultralight', 'light', 'balanced', 'heavy', 'auto'];

/**
 * Run a test function across all entry points.
 * @param {Function} testFn - Function receiving (entryPoint: string) => Promise<void>
 */
export async function forEachEntryPoint(testFn) {
  for (const ep of ENTRY_POINTS) {
    await testFn(ep);
  }
}

/**
 * Run a test function across all fetch implementations.
 * @param {Function} testFn - Function receiving (implName: string, implFn: Function) => Promise<void>
 */
export async function forEachFetchImpl(testFn) {
  const { fetchUltraLight, fetchLight, fetchBalanced, fetchHeavy } =
    await import('../lib/fetch.mjs');
  const impls = [
    ['fetchUltraLight', fetchUltraLight],
    ['fetchLight', fetchLight],
    ['fetchBalanced', fetchBalanced],
    ['fetchHeavy', fetchHeavy],
  ];
  for (const [name, fn] of impls) {
    await testFn(name, fn);
  }
}

/**
 * Run a test function across all tier strings.
 * @param {Function} testFn - Function receiving (tier: string) => Promise<void>
 */
export async function forEachTier(testFn) {
  for (const tier of TIER_STRINGS) {
    await testFn(tier);
  }
}

/**
 * Create a mock server that hangs during connect phase (never responds).
 * Exercises the real timeout error shape each tier throws.
 * @returns {Promise<{url: string, close: Function}>}
 */
export async function createHangServer() {
  const { createServer } = await import('node:net');
  const server = createServer((_socket) => {
    // Never respond — socket stays open until client's timeout fires
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    url: `http://127.0.0.1:${port}/hang`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * Create a mock server that sends headers but never sends body (mid-body stall).
 * Forces flush with one chunk then never ends — exercises body-read timeout path.
 * @returns {Promise<{url: string, close: Function}>}
 */
export async function createFlushedPartialBodyServer() {
  const { createServer } = await import('node:http');
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.write('partial-chunk'); // forces flush; reader now stalls mid-stream
    // no res.end() — body reader awaits forever until timeout
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    url: `http://127.0.0.1:${port}/hang-body-flushed`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * Create a mock server using .invalid TLD (RFC-guaranteed unresolvable).
 * Exercises DNS failure path without real network dependence.
 * @returns {string} URL with .invalid TLD
 */
export function createInvalidTldUrl(path = '/') {
  return `http://taxonomy-dns-pin.invalid${path}`;
}

/**
 * PII test cases for validation — each case has input text and expected redaction counts.
 * Used by PII filter pin tests.
 */
export const PII_TEST_CASES = [
  { input: 'Contact: user@example.com', expect: { email: 1 }, desc: 'basic email' },
  { input: 'Call 555-123-4567', expect: { phone: 1 }, desc: 'US phone' },
  { input: 'SSN: 123-45-6789', expect: { ssn: 1 }, desc: 'SSN pattern' },
  { input: 'Card: 4111 1111 1111 1111', expect: { credit_card: 1 }, desc: 'credit card' },
  { input: 'Server at 192.168.1.1', expect: { ipv4: 1 }, desc: 'IPv4 address' },
  { input: 'Email: john.doe@company.org', expect: { email: 1 }, desc: 'email with dots' },
  { input: 'Phone: +1 (555) 123-4567', expect: { phone: 1 }, desc: 'international phone' },
];

/**
 * Allowlist test cases — inputs that should NOT be redacted due to context.
 * Covers: code fences, JSON blocks, example domains, test domains, localhost IPs.
 */
export const ALLOWLIST_TEST_CASES = [
  { input: 'See ```user@test.com``` in code', expect: { email: 0 }, desc: 'code fence' },
  { input: '{"email": "user@test.com"}', expect: { email: 0 }, desc: 'JSON block' },
  { input: 'Visit example.com', expect: { email: 0 }, desc: 'example domain' },
  { input: 'Test at test.local', expect: { email: 0 }, desc: 'test domain' },
  { input: 'Localhost 127.0.0.1', expect: { ipv4: 0 }, desc: 'localhost IP' },
  { input: 'Code: `email@test.com`', expect: { email: 0 }, desc: 'inline code' },
  { input: 'Domain: example.org', expect: { email: 0 }, desc: 'example org' },
  { input: 'IP: 0.0.0.0', expect: { ipv4: 0 }, desc: 'zero IP' },
];

/**
 * Create a mock server that responds normally (for control tests).
 * @param {string} body - Response body
 * @param {number} status - HTTP status
 * @returns {Promise<{url: string, close: Function}>}
 */
export async function createNormalServer(body = 'OK', status = 200) {
  const { createServer } = await import('node:http');
  const server = createServer((req, res) => {
    res.writeHead(status, { 'content-type': 'text/plain' });
    res.end(body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    url: `http://127.0.0.1:${port}/`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
