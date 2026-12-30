// SPDX-License-Identifier: MIT
// ─── ROBOTS.TXT + AI.TXT + SITEMAP.XML ────────────────────────────────────────────────
// Lightweight robots.txt parser, ai.txt parser, and sitemap.xml fetcher.
// Uses native fetch() — no dependencies.
// Default-on compliance: robots.txt + ai.txt gate enforced unless explicitly opted out.

import { validateUrl, redactUrl, redactUrlsInText } from './ssrf.mjs';
import { fetchRaw, followRedirects, buildProxyFetchOpts } from './fetch.mjs';
import { PagehaulError, WAF_BLOCKED, INVALID_PROXY_URL } from './errors.mjs';
import { isQuiet } from './cli-utils.mjs';

// why shared predicate: every catch below defaults to "no rules", which for a
// WAF block or a bad --proxy scheme silently switches robots compliance off.
const _isBlockingError = (err) =>
  err instanceof PagehaulError && (err.code === WAF_BLOCKED || err.code === INVALID_PROXY_URL);

// ─── DOMAIN CACHE ─────────────────────────────────────────────────────────────
// why: batch mode scrapes many URLs per domain — fetching robots.txt once per domain
// avoids redundant network calls. Entries expire after ROBOTS_CACHE_TTL (matches
// DNS cache TTL in ssrf.mjs — 1 hour balances freshness vs network savings).

const _robotsCache = new Map();
const MAX_ROBOTS_CACHE = 200;
const ROBOTS_CACHE_TTL = 3600_000; // 1 hour — matches DNS cache TTL in ssrf.mjs

// ─── AI.TXT CACHE ──────────────────────────────────────────────────────────────
// Separate cache for ai.txt to respect different TTL semantics if needed
const _aiTxtCache = new Map();
const MAX_AI_TXT_CACHE = 200;
const AI_TXT_CACHE_TTL = 3600_000; // 1 hour — same as robots.txt for simplicity

// why: the 2MB body cap moved INTO fetchRaw (content-length precheck + streaming
// reader) when robots/sitemap fetches were routed through the shared machinery —
// the old local _readBodyCapped duplicated it and is deleted.

/**
 * Read at most `maxBytes` of a response body, then cancel the stream.
 * Never throws on oversize — it truncates.
 * why: the /sitemap.xml probe only needs a prefix to confirm XML shape;
 * real sitemaps exceed 1KB, so a hard cap would kill step 3 of discovery.
 */
async function _readSnippet(res, maxBytes = 256) {
  const reader = res.body?.getReader?.();
  if (!reader) return (await res.text()).slice(0, maxBytes); // test mocks
  const chunks = [];
  let total = 0;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
  }
  try {
    await reader.cancel();
  } catch {
    /* best-effort; an aborted stream must not reject unhandled */
  }
  return new TextDecoder().decode(Buffer.concat(chunks)).slice(0, maxBytes);
}

/**
 * Shared parsing logic for robots.txt and ai.txt.
 * @param {string} text - Raw text content to parse
 * @param {Object} [options] - { parseSitemap: boolean, parseCrawlDelay: boolean }
 * @returns {Object} { groups, disallow, allow, sitemap?, crawlDelay? }
 */
function _parseRobotsLike(text, options = {}) {
  const { parseSitemap = false, parseCrawlDelay = false } = options;
  const lines = text.split('\n').map((l) => l.trim());
  const groups = []; // [{ agents: string[], allow: string[], disallow: string[] }]
  let currentGroup = { agents: [], allow: [], disallow: [] };
  let seenAgent = false; // RFC 9309: rules before the first User-agent line are ignored
  let sitemap = null;
  let crawlDelay = null;

  for (const line of lines) {
    if (line.startsWith('#') || !line) continue;
    const [directive, ...rest] = line.split(':');
    const value = rest.join(':').trim();
    const d = directive.trim().toLowerCase();
    if (d === 'user-agent' && value) {
      // RFC 9309 §2.2.2: consecutive User-agent lines form one group.
      // If current group already has rules, push it before starting a new one.
      if (currentGroup.allow.length || currentGroup.disallow.length) {
        groups.push(currentGroup);
        currentGroup = { agents: [], allow: [], disallow: [] };
      }
      currentGroup.agents.push(value.toLowerCase());
      seenAgent = true;
    } else if (d === 'disallow' && value) {
      // RFC 9309 §2.2.2: rules before the first User-agent line are ignored.
      // Promoting them to an implicit `*` group shadows a later real `*`
      // group (groups.find() returns the first match) — a robots bypass.
      // FL-02: Parse-time cap — drop rules with pattern > 1000 chars (fail-open)
      if (seenAgent && value.length <= 1000) currentGroup.disallow.push(value);
    } else if (d === 'allow' && value) {
      // FL-02: Parse-time cap — drop rules with pattern > 1000 chars (fail-open)
      if (seenAgent && value.length <= 1000) currentGroup.allow.push(value);
    } else if (parseSitemap && d === 'sitemap' && value) {
      sitemap = value;
    } else if (parseCrawlDelay && d === 'crawl-delay' && value) {
      // RFC 9309: Crawl-delay directive within a group (after User-agent)
      if (seenAgent) {
        const parsed = parseFloat(value);
        if (Number.isFinite(parsed) && parsed >= 0) {
          // RFC 9309: crawl-delay is in seconds, convert to ms
          crawlDelay = Math.round(parsed * 1000);
        }
      }
    }
  }
  if (currentGroup.allow.length || currentGroup.disallow.length) {
    groups.push(currentGroup);
  }
  // If no groups at all (empty robots.txt or only pre-UA rules), add an implicit * group
  if (groups.length === 0) {
    groups.push({ agents: ['*'], allow: [], disallow: [] });
  }

  // Compat: flat disallow/allow from the * groups only (not the pagehaul
  // group — this surface predates group selection and stays `*`-scoped).
  // why union every * group: same §2.2.1 MUST as isAllowed's selection. This
  // used `.find()`, which left the compat surface reporting only the first
  // `*` group's rules — a latent trap for any reader that trusts it.
  const starGroups = groups.filter((g) => g.agents.includes('*'));
  const disallow = starGroups.flatMap((g) => g.disallow);
  const allow = starGroups.flatMap((g) => g.allow);

  const result = { groups, disallow, allow };
  if (parseSitemap) result.sitemap = sitemap;
  if (parseCrawlDelay) result.crawlDelay = crawlDelay;
  return result;
}

/**
 * Fetch and parse robots.txt for a given URL.
 * Caches results by domain so batch mode doesn't re-fetch.
 * @param {string} baseUrl - Full URL of any page on the domain
 * @param {Object} [options] - { proxy } — forwarded to fetchRaw (CLI --proxy)
 * @returns {Promise<Object>} { disallow: string[], allow: string[], sitemap: string|null }
 */
export async function fetchRobotsTxt(baseUrl, options = {}) {
  try {
    const url = new URL(baseUrl);
    const domain = url.host;
    if (_robotsCache.has(domain)) {
      const cached = _robotsCache.get(domain);
      if (Date.now() < cached.expiresAt) {
        // why: FIFO→LRU — delete+reinsert moves to end of Map iteration order
        _robotsCache.delete(domain);
        _robotsCache.set(domain, cached);
        return cached.rules;
      }
      _robotsCache.delete(domain); // expired — re-fetch
    }
    const robotsUrl = `${url.protocol}//${domain}/robots.txt`;
    if (!(await validateUrl(robotsUrl))) return { disallow: [], allow: [], sitemap: null };
    // why V4+V5: fetchRaw routes through the shared proxy/redirect/timeout
    // machinery — raw fetch() ignored options.proxy entirely (proxy users got
    // direct-connect robots.txt from their real IP). Non-2xx → coded throw →
    // the catch below returns the empty-rules default, same as the old !res.ok.
    // why options.timeout first: hard-coding 5000 here silently overrode the
    // caller's timeout (watch/bulk thread theirs) — found by the taxonomy pin.
    const text = await fetchRaw(robotsUrl, {
      proxy: options?.proxy,
      timeout: options?.timeout || 5000,
      maxBytes: options?.maxBytes || 2_000_000,
    });
    // Use shared parser for robots.txt (includes sitemap and crawl-delay)
    const result = _parseRobotsLike(text, { parseSitemap: true, parseCrawlDelay: true });
    _robotsCache.set(domain, { rules: result, expiresAt: Date.now() + ROBOTS_CACHE_TTL });
    // why: cap cache size — prevents unbounded growth in long-running HTTP/MCP servers
    if (_robotsCache.size > MAX_ROBOTS_CACHE) {
      _robotsCache.delete(_robotsCache.keys().next().value);
    }
    return result;
  } catch (err) {
    // F24: blocked robots must surface — only non-coded failures get the permissive default
    if (_isBlockingError(err)) throw err;
    // ponytail: log fetch failure — silent failure makes robots.txt debugging impossible.
    // shortcut: 404 (no robots.txt) is the common path — stay silent; gate the rest on --quiet.
    if (err?.code !== 'NOT_FOUND' && !isQuiet()) {
      console.warn('[robots] fetch failed for', redactUrl(baseUrl));
    }
    return { disallow: [], allow: [], sitemap: null };
  }
}

/**
 * Fetch and parse ai.txt for a given URL.
 * Similar to robots.txt but for AI training bot directives.
 * Caches results by domain so batch mode doesn't re-fetch.
 * @param {string} baseUrl - Full URL of any page on the domain
 * @param {Object} [options] - { proxy } — forwarded to fetchRaw (CLI --proxy)
 * @returns {Promise<Object>} { disallow: string[], allow: string[] }
 */
export async function fetchAiTxt(baseUrl, options = {}) {
  try {
    const url = new URL(baseUrl);
    const domain = url.host;
    if (_aiTxtCache.has(domain)) {
      const cached = _aiTxtCache.get(domain);
      if (Date.now() < cached.expiresAt) {
        // LRU promotion — preserve cached.expiresAt (no sliding TTL; matches fetchRobotsTxt):
        // delete+reinsert only refreshes Map iteration order, not lifetime.
        _aiTxtCache.delete(domain);
        _aiTxtCache.set(domain, cached);
        return cached.rules;
      }
      _aiTxtCache.delete(domain); // expired — re-fetch
    }
    const aiTxtUrl = `${url.protocol}//${domain}/ai.txt`;
    if (!(await validateUrl(aiTxtUrl))) return { disallow: [], allow: [] };
    // why V4+V5: fetchRaw routes through the shared proxy/redirect/timeout machinery
    const text = await fetchRaw(aiTxtUrl, {
      proxy: options?.proxy,
      timeout: options?.timeout || 5000,
      maxBytes: options?.maxBytes || 2_000_000,
    });
    // Use shared parser for ai.txt (no sitemap or crawl-delay)
    const result = _parseRobotsLike(text, { parseSitemap: false, parseCrawlDelay: false });
    _aiTxtCache.set(domain, { rules: result, expiresAt: Date.now() + AI_TXT_CACHE_TTL });
    if (_aiTxtCache.size > MAX_AI_TXT_CACHE) {
      _aiTxtCache.delete(_aiTxtCache.keys().next().value);
    }
    return result;
  } catch (err) {
    // F24: blocked ai.txt must surface — only non-coded failures get the permissive default
    if (_isBlockingError(err)) throw err;
    // ponytail: log fetch failure — silent failure makes ai.txt debugging impossible.
    // 404 (no ai.txt) is the common path — stay silent; gate the rest on --quiet, matching fetchRobotsTxt.
    if (err?.code !== 'NOT_FOUND' && !isQuiet()) {
      console.warn('[robots] ai.txt fetch failed for', redactUrl(baseUrl));
    }
    return { disallow: [], allow: [] };
  }
}

/**
 * Combined check for robots.txt and ai.txt access.
 * Returns detailed state for both for provenance logging.
 * @param {string} url - Full URL to check
 * @param {string} userAgent - User agent string (e.g., 'pagehaul/1.0.0')
 * @param {Object} [options] - { proxy, timeout, maxBytes }
 * @returns {Promise<Object>} { allowed: boolean, robotsState: string, aiTxtState: string }
 */
export async function checkRobotsAndAiTxt(url, userAgent, options = {}) {
  try {
    const [robotsRules, aiTxtRules] = await Promise.all([
      fetchRobotsTxt(url, options),
      fetchAiTxt(url, options),
    ]);

    // Use the same isAllowed logic for both (userAgent normalized per RFC 9309 inside isAllowed)
    const robotsAllowed = isAllowed(url, robotsRules, userAgent);
    const aiTxtAllowed = isAllowed(url, aiTxtRules, userAgent);

    // For provenance: track state of each check. 3-way contract:
    // (a) 404/error/SSRF-skip fallback ({disallow:[],allow:[]}, groups undefined) -> 'not-found'
    // (b) 200 OK with a parsed group list (groups defined, length >= 1) -> 'allowed'
    // (c) legacy manual rule arrays (no groups) -> 'allowed' or 'disallowed' per verdict
    const getState = (rules, allowed) => {
      if (!rules) return 'not-found';
      if (rules.groups === undefined) {
        if (rules.disallow?.length || rules.allow?.length)
          return allowed ? 'allowed' : 'disallowed';
        return 'not-found';
      }
      return rules.groups.length >= 1 ? (allowed ? 'allowed' : 'disallowed') : 'not-found';
    };

    return {
      allowed: robotsAllowed && aiTxtAllowed,
      robotsState: getState(robotsRules, robotsAllowed),
      aiTxtState: getState(aiTxtRules, aiTxtAllowed),
      robotsRules,
      aiTxtRules,
    };
  } catch (err) {
    if (_isBlockingError(err)) throw err;
    // Fail-open: if check fails for any reason other than WAF, allow
    console.warn(
      '[robots] checkRobotsAndAiTxt failed for',
      redactUrl(url),
      ':',
      redactUrlsInText(err.message),
    );
    return {
      allowed: true,
      robotsState: 'not-found',
      aiTxtState: 'not-found',
    };
  }
}

/**
 * Match a robots.txt path pattern against a URL path, returning the number of
 * octets consumed by the LONGEST match, or -1 for no match.
 *
 * Per RFC 9309 §2.2.2: `*` matches any sequence, `$` anchors to path end.
 * Everything else is a literal — the old implementation escaped regex
 * metacharacters before compiling, so `.` `?` `+` `-` in a rule were literal too.
 *
 * SECURITY: this replaced a regex that turned each `*` into `.*`. Five of them
 * over a non-matching path is catastrophic backtracking — measured at 126,978 ms
 * on a 320-octet path, on the event loop that crawl, the HTTP server and MCP all
 * share. `pattern` is parsed out of a REMOTE robots.txt, so any host pagehaul is
 * asked to crawl could stall all three. The old MAX_WILDCARDS cap bounded only
 * the pattern, not the cost: 5 was already the worst case, and the cap is the
 * production value.
 *
 * The wildcard cap is RETAINED, and it is load-bearing: stars past the 5th still
 * consume at most BOUNDED_GAP octets each, which is a rule SEMANTICS decision,
 * not a speed one. The matcher is now linear in path length per pattern part, so
 * the cap no longer prevents ReDoS — it still decides which pages are blocked.
 *
 * HOW: reachability DP over path offsets. `reach[p]` means "the pattern prefix
 * processed so far can end exactly at offset p". A star of bound g lets the next
 * literal start at any offset `occ` with some `p` in `[occ - g, occ]`; prefix
 * sums turn that into an O(1) query, so each part costs O(n) rather than O(n^2).
 * Every reachable offset is kept, not just the longest — a greedy-only matcher
 * would have to backtrack to be correct (`^.*a.*b` against `/abb` matches only by
 * backtracking), which is the very thing being removed.
 *
 * @param {string} pattern - robots.txt path pattern (e.g. "/tmp/*", "/*.php$")
 * @param {string} path - URL pathname
 * @returns {number} longest-match length in octets, or -1
 * @internal exported only so `robots-glob-redos.test.mjs` can diff it against
 * the regex it replaced — a pin that cannot call the matcher can only re-assert
 * the same examples it was written from.
 */
const _globCache = new Map();
const MAX_WILDCARDS = 5;
const BOUNDED_GAP = 200;
const MAX_GLOB_CACHE = 200; // matches _robotsCache cap — FIFO eviction to bound memory
// FL-02: Cap robots.txt glob pattern and path lengths to prevent memory-DoS
// Parse-time: drop rules with pattern > 1000 chars (fail-open)
const MAX_GLOB_PATTERN_LENGTH = 1000;
// isAllowed/_globMatchLength: allow paths beyond 8192 chars (fail-open)
const MAX_GLOB_PATH_LENGTH = 8192;

function _globParts(pattern) {
  const cached = _globCache.get(pattern);
  if (cached) return cached;
  // FL-02: Cap pattern length to prevent memory-DoS from oversized robots.txt rules
  // Fail-open: return a parsed pattern that matches nothing (impossible literal)
  if (pattern.length > MAX_GLOB_PATTERN_LENGTH) {
    const parsed = { parts: ['\0'], anchoredEnd: false };
    _globCache.set(pattern, parsed);
    return parsed;
  }
  const anchoredEnd = pattern.endsWith('$');
  // Everything between the wildcards is a literal — no escaping pass needed,
  // because nothing here is handed to a regex engine.
  const parsed = { parts: (anchoredEnd ? pattern.slice(0, -1) : pattern).split('*'), anchoredEnd };
  _globCache.set(pattern, parsed);
  // why: FIFO eviction — cap cache to prevent memory-DoS from adversarial robots.txt patterns
  if (_globCache.size > MAX_GLOB_CACHE) {
    _globCache.delete(_globCache.keys().next().value);
  }
  return parsed;
}

/**
 * Next occurrence of `lit` at or after `from`, or -1 if there is none.
 *
 * The empty literal needs its own arm: `String.prototype.indexOf('')` does NOT
 * return -1 past the end of the string — it clamps the offset and returns
 * `path.length`. A `while (occ !== -1)` scan over it therefore never terminates,
 * and an empty literal is not exotic: a leading, trailing or doubled `*`
 * produces one, so `/`, `/*/ ` and `; /*a*` are all ordinary robots rules.
 */
function _nextOccurrence(path, lit, from) {
  if (lit !== '') return path.indexOf(lit, from);
  return from > path.length ? -1 : from;
}

export function _globMatchLength(pattern, path) {
  // FL-02: Cap path length to prevent memory-DoS from oversized URL paths
  // Fail-open: paths beyond the cap are allowed (no match = allowed)
  if (path.length > MAX_GLOB_PATH_LENGTH) {
    return -1;
  }
  const { parts, anchoredEnd } = _globParts(pattern);
  const n = path.length;
  const last = parts.length - 1;

  // The match is anchored to the start of the path (the old regex's `^`).
  if (!path.startsWith(parts[0])) return -1;

  const reach = new Uint8Array(n + 1);
  reach[parts[0].length] = 1;
  let lo = parts[0].length; // lowest reachable offset — an unbounded gap needs only this
  let hi = parts[0].length; // highest reachable offset

  for (let i = 1; i <= last; i++) {
    const lit = parts[i];
    const bounded = i - 1 >= MAX_WILDCARDS;
    // ponytail: prefix sums are built only for bounded gaps. An unbounded gap
    // reduces to "is any reachable offset <= occ", which `lo` answers in O(1) —
    // so the common case (<= 5 wildcards) never allocates an n-sized scratch.
    let pre = null;
    if (bounded) {
      pre = new Int32Array(n + 2);
      for (let p = 0; p <= n; p++) pre[p + 1] = pre[p] + reach[p];
    }

    reach.fill(0);
    let nextLo = -1;
    hi = -1;
    for (
      let occ = _nextOccurrence(path, lit, 0);
      occ !== -1;
      occ = _nextOccurrence(path, lit, occ + 1)
    ) {
      // A trailing `$` forces the final literal to terminate at the path end.
      if (i === last && anchoredEnd && occ + lit.length !== n) continue;
      const ok = bounded
        ? pre[occ + 1] > pre[occ - BOUNDED_GAP < 0 ? 0 : occ - BOUNDED_GAP]
        : occ >= lo;
      if (!ok) continue;
      const end = occ + lit.length;
      reach[end] = 1;
      if (nextLo === -1) nextLo = end;
      hi = end;
    }
    if (nextLo === -1) return -1;
    lo = nextLo;
  }

  // `$` means the match spans the whole path, so its length is n — not hi. A
  // `$`-only rule matching nothing at all is why this cannot just return hi.
  if (anchoredEnd) return hi === n ? n : -1;
  return hi;
}

/**
 * Normalize a UA string to the RFC 9309 product token (strip '/version' suffix).
 * Omitted/empty UA defaults to 'pagehaul'. Lowercased to match parsed agents.
 * @param {string|undefined} ua
 * @returns {string}
 */
function _robotUserAgent(ua) {
  if (!ua) return 'pagehaul';
  return String(ua).trim().split('/')[0].toLowerCase() || 'pagehaul';
}

/**
 * Check if a URL is allowed by robots.txt rules.
 * Per RFC 9309: most-specific rule (longest path prefix) wins.
 * If allow and disallow match at equal length, allow wins.
 * Supports `*` (any chars) and `$` (end anchor) per RFC 9309 §2.2.2.
 * @param {string} url - Full URL to check
 * @param {Object} rules - Rules from fetchRobotsTxt()
 * @param {string} [userAgent='pagehaul'] - UA product token; '/version' suffix stripped per RFC 9309
 * @returns {boolean} true if allowed (default: allowed)
 */
export function isAllowed(url, rules, userAgent) {
  // why only the `!rules` guard survives: the second clause read the flat
  // `disallow`/`allow` arrays, which are derived from the `*` groups alone (see
  // the "Compat" block in fetchRobotsTxt). A robots file whose rules live in a
  // non-`*` group therefore left both arrays empty and made this return true for
  // EVERY path, before group selection ran at all — measured on two `pagehaul`
  // groups, where both rules were ignored rather than merely the second. That is
  // a robots BYPASS, not a latency artifact. With no groups the longest-match
  // loop below matches nothing and returns true on its own, so the short-circuit
  // was redundant as well as wrong.
  if (!rules) return true;

  let path;
  try {
    path = new URL(url).pathname;
  } catch {
    return true;
  }

  // Cap evaluated path at ~8 KB — bound the match loop; over-long paths
  // are allowed (fail-open) so a hostile robots.txt can never widen into a DoS (FL-02).
  if (path.length > MAX_GLOB_PATH_LENGTH) return true;
  const cappedPath = path;

  // Group-scoped evaluation (RFC 9309 §2.2.2):
  // Select the applicable group — pagehaul-specific groups win over *, otherwise
  // fall back to * groups. Longest-prefix-wins within the selection.
  //
  // why every match and not just the first: §2.2.1 is normative — "If there is
  // more than one group matching the user-agent, the matching groups' rules MUST
  // be combined into one group" (RFC 9309 lines 202-206). `.find()` silently
  // discarded every group after the first, so a robots file split across two
  // `User-agent: *` blocks obeyed only the first half. Splitting a group is a
  // routine hand-authoring accident (a Sitemap line between two rule blocks is
  // the usual cause) and the parser makes it trivial to produce.
  //
  // why pagehaul and * are NOT merged together: they are a precedence pair, not a
  // match set. A token group fully replaces the `*` group per §2.2.1 lines
  // 241-243 — "If no group matches the product token ... no rules apply" from the
  // `*` group. Only groups carrying the SAME token combine.
  //
  // why union rather than "allow if any group allows": specificity still decides.
  // The union feeds the longest-match-wins loop below, so a longer `allow` in a
  // later group beats a shorter `disallow` in an earlier one, per §2.2.2. Scoring
  // each group in isolation and OR-ing the verdicts would invert that.
  let evalAllow, evalDisallow;
  if (rules.groups && rules.groups.length > 0) {
    const _matching = (token) => rules.groups.filter((g) => g.agents.includes(token));
    const productAgent = _robotUserAgent(userAgent);
    const phGroups = _matching(productAgent);
    const selected = phGroups.length > 0 ? phGroups : _matching('*');
    // No token group and no `*` group: §2.2.1 — "no rules apply".
    if (selected.length === 0) return true;
    evalAllow = selected.flatMap((g) => g.allow);
    evalDisallow = selected.flatMap((g) => g.disallow);
  } else {
    evalAllow = rules.allow;
    evalDisallow = rules.disallow;
  }

  // why: RFC 9309 §2.2.2 — "The most specific match found MUST be used. The
  // most specific match is the match that has the most octets." That is a
  // property of what MATCHED THE PATH, not of the rule's source text.
  //
  // why this was `rule.length` and is now the match length: `$` is not an octet
  // of any path — RFC 9309 defines it as "Designates the end of the match
  // pattern", a zero-width assertion (rfc9309.txt:313-316). Counting it
  // over-scores every `$`-terminated rule by exactly one, which can hand the win
  // to a rule that matched FEWER octets. `/foo` and `/foo$` are equivalent
  // matches on `/foo` (4 octets each), and §2.2.2 says an equivalent allow
  // "SHOULD be used" — but the old metric scored them 4 and 5 and blocked.
  //
  // why the match length and not a boolean: "has the most octets" IS the
  // ranking. A boolean gives every rule that matches the same score, so the
  // longest rule stops winning and §2.2.2 collapses.
  let bestLen = -1;
  let bestType = null; // 'allow' or 'disallow'

  // ponytail: `*` still gets a proxy, not a true expansion. A rule like
  // `/docs/*` scores the octets it actually consumed, which is right whenever
  // the wildcard is not load-bearing. When it IS load-bearing (`/*` against a
  // deep path) the match length is the full path, which is the RFC answer but
  // is coarser than counting per-expansion octets. That is the known ceiling;
  // upgrade only if a real robots.txt depends on the finer measure.
  // Defense-in-depth: also cap rule pattern length at 1000 chars in isAllowed
  // (parse-time cap in fetchRobotsTxt is the primary; this catches manually
  // constructed rules objects). Fail-open: skip over-long rules.
  for (const rule of evalAllow) {
    if (rule.length > MAX_GLOB_PATTERN_LENGTH) continue;
    const len = _globMatchLength(rule, cappedPath);
    if (len > bestLen) {
      bestLen = len;
      bestType = 'allow';
    }
  }
  for (const rule of evalDisallow) {
    if (rule.length > MAX_GLOB_PATTERN_LENGTH) continue;
    const len = _globMatchLength(rule, cappedPath);
    if (len > bestLen) {
      bestLen = len;
      bestType = 'disallow';
    }
  }

  // No match = allowed by default
  if (bestType === null) return true;
  // Equal-length allow wins over disallow (RFC 9309 §2.1)
  return bestType === 'allow';
}

/**
 * Fetch sitemap.xml and extract all URLs.
 * Supports standard sitemap.xml and sitemap index files.
 * @param {string} url - URL of the sitemap.xml (or any page to auto-detect)
 * @returns {Promise<string[]>} Array of URLs found in sitemap
 */
export async function fetchSitemap(url, options = {}) {
  try {
    if (!(await validateUrl(url))) return [];
    // why V4+V5: fetchRaw shares the tier proxy/redirect/timeout machinery —
    // raw fetch() meant --proxy users' sitemap requests bypassed the proxy.
    // why || not spread: options.timeout was force-overridden to 10s before —
    // same caller-timeout bug as fetchRobotsTxt.
    const text = await fetchRaw(url, {
      ...options,
      timeout: options?.timeout || 10_000,
      maxBytes: options?.maxBytes || 2_000_000,
    });
    const urls = [];
    // Extract <loc> tags — works for both sitemap and sitemap index
    const locRegex = /<loc>(.*?)<\/loc>/g;
    let match;
    while ((match = locRegex.exec(text)) !== null) {
      urls.push(match[1].trim());
    }
    return urls;
  } catch (err) {
    // F24: blocked sitemap must surface — only non-coded failures return empty
    if (_isBlockingError(err)) throw err;
    console.warn('[robots] sitemap fetch failed:', redactUrl(url));
    return [];
  }
}

/**
 * Discover the sitemap URL for a site given any URL.
 * @param {string} url - any page URL on the target domain
 * @returns {Promise<string|null>} discovered sitemap URL, or null if none found
 * Order: (1) input is already a sitemap (pathname ends .xml) → input
 *        (2) robots.txt Sitemap: directive → that URL
 *        (3) {origin}/sitemap.xml probe → that URL if valid XML
 *        (4) null
 */
export async function discoverSitemapUrl(url, options = {}) {
  try {
    if (!(await validateUrl(url))) return null;
    const parsed = new URL(url);
    // Step 1: input already IS a sitemap
    if (parsed.pathname.endsWith('.xml') || parsed.pathname.endsWith('.xml.gz')) return url;

    // Step 2: robots.txt Sitemap: directive — validate before trusting a remote
    // directive (SSRF target); an invalid one falls through to the /sitemap.xml probe.
    const rules = await fetchRobotsTxt(`${parsed.origin}/robots.txt`, options);
    if (rules.sitemap && (await validateUrl(rules.sitemap))) return rules.sitemap;

    // Step 3: probe /sitemap.xml
    const probe = `${parsed.origin}/sitemap.xml`;
    if (!(await validateUrl(probe))) return null;
    // SECURITY: redirect:'manual' — native auto-follow skips per-hop
    // validateRedirectUrl, letting a 302 escape SSRF.
    // why V4+V5: buildProxyFetchOpts attaches the LRU'd ProxyAgent when
    // options.proxy is set — the probe respects --proxy like every other fetch.
    // Pass options?.timeout through so caller-supplied timeouts are honored instead of
    // the hard-coded 10s default in buildProxyFetchOpts.
    const res = await followRedirects(probe, (u) =>
      fetch(u, buildProxyFetchOpts(options.proxy, options?.timeout)),
    );
    if (!res.ok) return null;
    // Snippet reader: read only the first 256 bytes then cancel — real
    // sitemaps exceed 1KB, and _readBodyCapped(1024) would throw
    // ROBOTS_BODY_TOO_LARGE instead of truncating (step 3 = dead code).
    const snippet = await _readSnippet(res, 256);
    // Confirm it's XML, not an HTML error page
    if (/<urlset|<sitemapindex/i.test(snippet)) return probe;
    return null;
  } catch (err) {
    // A probe that genuinely cannot fetch robots.txt is a detection loss, not a
    // compliance one — but this frame wraps fetchRobotsTxt, so it would otherwise
    // re-swallow that rethrow and launder a pre-network config error into "no sitemap".
    if (_isBlockingError(err)) throw err;
    return null;
  }
}
