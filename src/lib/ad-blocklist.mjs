// SPDX-License-Identifier: MIT
// Optional ad/tracker domain blocklist — matched from a USER-SUPPLIED hosts file.
//
// Why there is no bundled dataset: pagehaul ships no third-party domain list.
// The previously vendored 16k-domain JSON carried no author, URL or licence, and
// the generator that produced it discarded every `#` comment — which is exactly
// where upstream attribution lives. Redistribution was the problem, not the
// parsing. `isTrackerDomain` stays a plain hosts-file matcher; you point it at
// your own file.
//
//   PAGEHAUL_BLOCKLIST_FILE=/path/to/hosts   enable
//   PAGEHAUL_AD_BLOCK_DISABLE=1              explicit off
//   (neither set)                            OFF BY DEFAULT — not an error
//
// why this module must never throw: browser-extract.mjs:47 catches everything from
// this call and does `route.abort('blockedbyclient')`. A throw here aborts EVERY
// intercepted request and the scrape returns a blank page. A missing file, an
// unreadable path and a corrupt file are all NORMAL, so all three are absorbed.

import { readFile } from 'node:fs/promises';
import { redactUrlsInText } from './ssrf.mjs';

// A hostname, not an IP and not a bare label. The dot is required on purpose: a
// hosts file legitimately carries `127.0.0.1 localhost`, and after taking the last
// field that leaves `localhost` in the set — where isTrackerDomain('localhost')
// would match and abort every request to the user's own machine. TLD is alphabetic
// so IP literals are rejected too.
const VALID_DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

let _set = null;
let _setKey = null;
let _warned = false;

function _warnOnce(msg) {
  if (_warned) return;
  _warned = true;
  // Redact HERE, at the sink, rather than at the call site. `msg` embeds both the
  // operator's configured path and `err.message` — and fs errors quote the path
  // they failed on, so redacting the path argument alone leaves the same string
  // leaking one clause later. redactUrlsInText leaves a plain filesystem path
  // intact (redactUrl() would return '[invalid URL]' for it and destroy the only
  // actionable part of the warning) while still stripping URL userinfo and query.
  process.stderr.write(
    `pagehaul: blocklist ${redactUrlsInText(msg)}; continuing without ad blocking\n`,
  );
}

async function _loadDomains() {
  const disabled = process.env.PAGEHAUL_AD_BLOCK_DISABLE === '1';
  const path = disabled ? '' : (process.env.PAGEHAUL_BLOCKLIST_FILE ?? '').trim();
  const key = disabled ? 'off' : path || '';

  // Keyed on the configuration, not just "loaded once". Caching on a bare flag
  // means the first state a process ever sees is the only state it can ever
  // answer for, which makes the whole state family untestable.
  if (_set && _setKey === key) return _set;

  // Publish the empty set BEFORE the await, not after. A second caller arriving
  // while this read is in flight then sees "nothing is blocked yet" instead of
  // the PREVIOUS file's domains — which matters because the cache is keyed on
  // configuration, so the key has already flipped by this point.
  _set = new Set();
  _setKey = key;
  if (!path) return _set; // off by default — not an error

  try {
    const raw = await readFile(path, 'utf8');
    for (const line of raw.split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('#') || t.startsWith('!')) continue;
      // hosts format: `0.0.0.0 domain` — the hostname is the last field.
      const d = t.toLowerCase().split(/\s+/).pop();
      if (d && d.length <= 253 && VALID_DOMAIN_RE.test(d)) _set.add(d);
    }
  } catch (err) {
    // Nothing to undo: readFile is atomic — it resolves with the whole string or
    // rejects before any line is parsed, so there is no partially populated set
    // to reset. Mutation-proved: removing a hypothetical reset changes nothing.
    _warnOnce(`unreadable (${path}): ${err.code ?? err.message}`);
  }
  return _set;
}

/**
 * Is this hostname (or any of its parent domains) in the user's blocklist?
 * @param {string} hostname
 * @returns {Promise<boolean>}
 */
export async function isTrackerDomain(hostname) {
  if (process.env.PAGEHAUL_AD_BLOCK_DISABLE === '1') return false;
  const set = await _loadDomains();
  // `h` must be reassigned every iteration, not just indexed. Slicing the
  // original string while advancing an index derived from the slice never
  // terminates: `idx` is re-read from the shortened `suffix` but applied to the
  // untouched `h`, so it converges on a fixed point and never reaches -1.
  // Every host with 3+ labels that is not itself a list entry, and that does not
  // hit on its first parent, spins here — `www.example.co.uk` and
  // `127.0.0.1` included. Called per intercepted request from the browser-tier
  // SSRF route handler, one such host pins a core and `page.goto` never returns.
  // entries are lowercased when loaded (line 72) — lowercase the lookup too so
  // mixed-case hostnames match (e.g. 'TRACKER.EXAMPLE.COM' → 'tracker.example.com').
  let h = hostname.replace(/^www\./, '').toLowerCase();
  if (set.has(h)) return true;
  let idx = h.indexOf('.');
  while (idx !== -1) {
    h = h.slice(idx + 1);
    if (set.has(h)) return true;
    idx = h.indexOf('.');
  }
  return false;
}
