// SPDX-License-Identifier: MIT
// ─── DOCTOR: environment diagnostics ──────────────────────────────────────────

import * as os from 'node:os';
import { loadConfig } from './config.mjs';
import { selectBrowser } from './detect.mjs';
import { validateUrl, redactUrlsInText } from './ssrf.mjs';
import { SSRF_BLOCKED } from './errors.mjs';
import { VERSION } from './version.mjs';

// Strict SemVer 2.0.0 parser (zero dependency). engines.node:
// '>=24.24.0 <25 || >=26.0.0' — reject EOL 25.x and anything below 24.24.0.
// All prereleases are excluded; +build metadata is ignored (SemVer 2.0.0 §10).
// Leading zeros, wrong segment counts, non-numeric components, and whitespace
// all fail the regex, so no NaN can ever leak into the comparison.
const SEMVER_REGEX =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

function parseSemver(version) {
  if (typeof version !== 'string') return null;
  const m = version.match(SEMVER_REGEX);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] ?? undefined,
    build: m[5] ?? undefined,
  };
}

// engines.node is '>=24.24.0 <25 || >=26.0.0' — reject EOL 25.x and anything
// below 24.24.0. A naive >= 24.24.0 would wrongly accept all of 25.x.
function satisfiesEngineRange(version) {
  const s = parseSemver(version);
  if (!s) return false;
  if (s.prerelease !== undefined) return false;
  return (s.major === 24 && (s.minor > 24 || (s.minor === 24 && s.patch >= 0))) || s.major >= 26;
}

export { satisfiesEngineRange };

function checkNodeVersion() {
  const ok = satisfiesEngineRange(process.version);
  return {
    label: `Node.js ${process.version}`,
    ok,
    hint: ok
      ? null
      : `Unsupported Node.js ${process.version} — engines require >=24.24.0 <25 or >=26.0.0`,
  };
}

function checkConfig() {
  try {
    loadConfig();
    return { label: 'Config: parsed OK', ok: true, hint: null };
  } catch {
    // error intentionally ignored; static hint returned
    return {
      label: 'Config: parse error',
      ok: false,
      hint: 'Check the endpoint and credentials; see server logs for details',
    };
  }
}

function checkBrowser() {
  const browser = selectBrowser();
  if (!browser) {
    return {
      label: 'Browser: not found',
      ok: false,
      hint: 'Balanced/heavy tiers unavailable. Install Chromium or set CHROMIUM_PATH.',
      warn: true,
    };
  }
  return { label: `Browser: ${browser.name}`, ok: true, hint: null };
}

// why a default of "not probed": this command used to fire an UNPROMPTED fetch at
// httpbin.org on every run. For a tool whose pitch is "runs on your $5 VPS, no phones home",
// an unannounced third-party request on a diagnostic command is a positioning defect, not just
// a technical one — and on a locked-down or air-gapped host it cost a guaranteed 5s stall.
// The check is NOT removed (scope boundary); it is opt-in, and the default says so plainly
// rather than reporting a result nobody asked for.
const DEFAULT_PROBE_URL = 'https://httpbin.org/get';

async function checkNetwork({ online, probeUrl } = {}) {
  if (!online && !probeUrl) {
    return {
      label: 'Network: not probed',
      ok: true,
      hint: 'No request made — pagehaul does not phone home. Pass --online to test reachability.',
      warn: true,
    };
  }
  const target = probeUrl || DEFAULT_PROBE_URL;
  try {
    const start = Date.now();
    // SEC: followRedirects, NOT a bare fetch. `fetch` follows redirects automatically, so
    // validating only the entry URL left a one-hop bypass: a public host answers 302 with
    // Location: http://169.254.169.254/ and the guard the CLI applied is silently undone by
    // the transport. followRedirects validates EVERY hop (validateRedirectUrl) and re-checks
    // the final URL, which is what makes the entry-URL check meaningful. Reused rather than
    // re-implemented — a hand-rolled `redirect: 'manual'` loop here is the project's
    // "never define ad-hoc logic where a canonical helper exists" rule, and it would be a
    // fourth redirect implementation to keep in sync.
    const { followRedirects } = await import('./fetch.mjs');
    // One signal for the WHOLE chain, created before the first hop. AbortSignal.timeout is an
    // absolute deadline, not a per-request budget — so sharing it across hops keeps the probe
    // bounded at 5s total. A fresh signal per hop would make the ceiling 5s × MAX_HOPS.
    const signal = AbortSignal.timeout(5000);
    await followRedirects(target, (u) => fetch(u, { redirect: 'manual', signal }));
    const ms = Date.now() - start;
    if (ms > 5000) {
      return { label: `Network: slow (${ms}ms)`, ok: true, hint: null, warn: true };
    }
    return { label: `Network: reachable (${ms}ms)`, ok: true, hint: null };
  } catch (err) {
    // followRedirects throws on any non-2xx, but for a REACHABILITY probe an HTTP status is
    // the answer, not a failure — a 403 proves the host answered. Every status-carrying throw
    // in followRedirects attaches meta.status; SSRF blocks and transport errors do not. So
    // this discriminates "reached it, it said no" from "never reached it" without
    // re-parsing messages. (Reporting a 403 as "unreachable" would be a lie about the network.)
    if (err?.meta?.status) {
      return {
        label: `Network: reachable (HTTP ${err.meta.status})`,
        ok: true,
        hint: 'The host answered — connectivity confirmed, though the request was refused.',
        warn: true,
      };
    }
    // An SSRF block is NOT connectivity information — reporting it as "unreachable" would
    // send the user off to debug their firewall when the real answer is the URL they passed.
    if (err?.code === SSRF_BLOCKED) {
      return {
        label: 'Network: probe blocked',
        ok: true,
        hint: `${redactUrlsInText(err.message)} — a redirect hop left the public internet.`,
        warn: true,
      };
    }
    return {
      label: 'Network: unreachable',
      ok: true,
      hint: 'Network check failed — may be offline or behind a firewall.',
      warn: true,
    };
  }
}

function checkRAM() {
  const totalGB = os.totalmem() / 1024 ** 3;
  const label = `RAM: ${totalGB.toFixed(1)}GB`;
  if (totalGB >= 2) return { label, ok: true, hint: null };
  if (totalGB >= 1)
    return {
      label,
      ok: true,
      hint: 'Balanced/heavy tiers may OOM. Use ultralight/light.',
      warn: true,
    };
  return { label, ok: false, hint: 'Insufficient RAM. Pagehaul requires at least 1GB.' };
}

async function checkSSRF() {
  try {
    const blocked1 = !(await validateUrl('file:///etc/passwd'));
    const blocked2 = !(await validateUrl('http://127.0.0.1'));
    if (blocked1 && blocked2) {
      return { label: 'SSRF module: loaded', ok: true, hint: null };
    }
    return {
      label: 'SSRF module: broken',
      ok: false,
      hint: 'SSRF validation not blocking expected URLs.',
    };
  } catch {
    return { label: 'SSRF module: error', ok: false, hint: 'SSRF module threw during validation.' };
  }
}

/**
 * Run environment diagnostics.
 * @param {object} [opts]
 * @param {boolean} [opts.online] - Opt in to the remote reachability probe.
 * @param {string} [opts.probeUrl] - Probe this URL instead of the default target.
 */
export async function runDoctor(opts = {}) {
  console.log(`pagehaul doctor v${VERSION}\n`);

  const checks = [
    checkNodeVersion(),
    checkConfig(),
    checkBrowser(),
    await checkNetwork(opts),
    checkRAM(),
    await checkSSRF(),
  ];

  let warnings = 0;
  let failures = 0;

  for (const check of checks) {
    if (check.ok && !check.warn) {
      console.log(`  ✅ ${check.label}`);
    } else if (check.warn) {
      console.error(`  ⚠️  ${check.label}`);
      if (check.hint) console.error(`     ${check.hint}`);
      warnings++;
    } else {
      console.error(`  ❌ ${check.label}`);
      if (check.hint) console.error(`     ${check.hint}`);
      failures++;
    }
  }

  console.log('');
  if (failures > 0) {
    console.error(`${failures} failure(s), ${warnings} warning(s).`);
    // why process.exit and not process.exitCode: scrape.mjs:182 calls
    // process.exit(0) right after the admin handler returns, which discards a
    // pending exitCode. Without this, `pagehaul doctor` reported ❌ rows and
    // exited 0 — a CI probe or `doctor && deploy` went green on a broken
    // install. Exit here instead, after the summary has printed.
    process.exit(1);
  } else if (warnings > 0) {
    console.log(`${warnings} warning(s).`);
  } else {
    console.log('All checks passed.');
  }
}
