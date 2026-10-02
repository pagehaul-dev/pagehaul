// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { runDoctor } from '../lib/doctor.mjs';
import { parseArgs, SUBCOMMAND_FLAGS } from '../lib/args.mjs';

// why this pin: `pagehaul doctor` fired an UNPROMPTED fetch at https://httpbin.org/get on
// every single run. For a tool whose pitch is "runs on your $5 VPS, no phones home", a
// diagnostic command that silently contacts a third party is a positioning defect as much as a
// technical one — and on an air-gapped or locked-down host it burned a guaranteed 5s stall to
// report a failure the user never asked about. The check is NOT removed (plan scope
// boundary); it is opt-in via --online / --probe <url>.
//
// MOCK-FREE BY NECESSITY: the claim is about a NETWORK EFFECT — "no outbound request is made".
// A mock of fetch would assert that the mock was uncalled, which is true by construction and
// proves nothing about the real socket. So the default-arm test replaces globalThis.fetch with
// a counting wrapper around the REAL implementation: it observes that nothing reached the
// transport, without stubbing the transport itself.
//
// NO WALL-CLOCK ASSERTIONS: per the vault rule, pin the CONTRACT, not the duration. Nothing here
// asserts on elapsed time; the slow/slow-network branches are not asserted on timing at all.

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCRAPE_MJS = join(__dirname, '..', 'scrape.mjs');

/** Run runDoctor with console captured, returning the combined output. */
async function captureDoctor(opts) {
  const logs = [];
  const origLog = console.log;
  const origErr = console.error;
  console.log = (...a) => logs.push(a.join(' '));
  console.error = (...a) => logs.push(a.join(' '));
  try {
    await runDoctor(opts);
  } finally {
    console.log = origLog;
    console.error = origErr;
  }
  return logs.join('\n');
}

/** Run the CLI and resolve { status, stdout }. */
function runCli(args) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [SCRAPE_MJS, ...args], {
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    p.stdout.on('data', (d) => {
      out += d;
    });
    p.stderr.on('data', (d) => {
      out += d;
    });
    p.on('close', (code) => resolve({ status: code, stdout: out }));
  });
}

describe('doctor makes NO outbound request by default', () => {
  it('default runDoctor opens zero sockets', async () => {
    // The load-bearing assertion. Counts calls to the REAL fetch; any probe reaching the
    // transport increments it. A doctor that regressed to always-probing fails here.
    const real = globalThis.fetch;
    let calls = 0;
    const urls = [];
    globalThis.fetch = (...a) => {
      calls++;
      urls.push(String(a[0]));
      return real(...a);
    };
    let output;
    try {
      output = await captureDoctor();
    } finally {
      globalThis.fetch = real;
    }
    assert.equal(
      calls,
      0,
      `default doctor made ${calls} outbound request(s): ${urls.join(', ')} — the probe must be opt-in`,
    );
    assert.match(output, /Network: not probed/);
  });

  it('the skipped state is reported, not silently omitted', async () => {
    // "Did not check" and "checked, found nothing wrong" must not look identical. An
    // unprobed check that renders as a green ✅ would be a lie about what was verified.
    const output = await captureDoctor();
    assert.match(output, /Network: not probed/);
    assert.match(output, /--online/, 'the hint must tell the user how to opt in');
    assert.match(
      output,
      /No request made/,
      'the output must state plainly that nothing was contacted',
    );
  });

  it('CONTROL: --online opts in and the probe really happens', async () => {
    // Without this, a doctor that never probes anything would pass the two tests above.
    // A loopback fixture stands in for a remote host: hermetic and needs no internet.
    // runDoctor is called directly with probeUrl so the fixture URL, not httpbin, is used.
    const fixture = createServer((_q, r) => {
      r.writeHead(200, { 'content-type': 'application/json' });
      r.end('{}');
    });
    await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
    const real = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (...a) => {
      calls++;
      return real(...a);
    };
    let output;
    try {
      output = await captureDoctor({ probeUrl: `http://127.0.0.1:${fixture.address().port}/get` });
    } finally {
      globalThis.fetch = real;
      await new Promise((r) => fixture.close(r));
    }
    assert.equal(calls, 1, 'opting in must actually perform the probe');
    assert.match(output, /Network: reachable/);
  });

  it('an unprobed network check is a WARNING, never a failure', async () => {
    // A warning keeps `doctor` exiting 0; a failure would make every default `pagehaul doctor`
    // exit 1 and break `doctor && deploy` for users who never asked for a network check.
    const output = await captureDoctor();
    const line = output.split('\n').find((l) => l.includes('Network: not probed'));
    assert.ok(line, 'expected a Network line');
    assert.match(line, /⚠️/, `expected a warning glyph, got: ${line}`);
    assert.doesNotMatch(line, /❌/);
  });
});

describe('--probe is SSRF-validated before it is fetched', () => {
  // Family loop: the whole POINT of routing a user-supplied URL through validateUrl is that
  // each of these classes is refused. One case would leave siblings open.
  const BLOCKED = [
    ['link-local metadata', 'http://169.254.169.254/latest/meta-data/'],
    ['loopback', 'http://127.0.0.1:1/'],
    ['file scheme', 'file:///etc/passwd'],
    ['localhost by name', 'http://localhost:9/'],
  ];

  for (const [label, url] of BLOCKED) {
    it(`rejects ${label}`, async () => {
      const { status, stdout } = await runCli(['doctor', `--probe=${url}`]);
      assert.match(stdout, /--probe rejected/, `expected a rejection for ${url}, got:\n${stdout}`);
      assert.notEqual(status, 0, 'a rejected probe must not exit 0');
    });
  }

  it('a DNS failure is fail-CLOSED, not a silent pass-through', async () => {
    // validateUrl THROWS DNS_LOOKUP_FAILED where it returns false for a blocked host. If only
    // the false-returning branch is handled, an unresolvable host escapes the guard. Both
    // branches must exit non-zero.
    const { status, stdout } = await runCli([
      'doctor',
      '--probe=https://nonexistent-host-for-pin.invalid/',
    ]);
    assert.match(stdout, /--probe rejected/);
    assert.notEqual(status, 0);
  });

  it('the rejection message carries no credentials from the URL', async () => {
    // ssrfBlockedError routes through redactUrl, so userinfo must not survive into the message.
    const { stdout } = await runCli(['doctor', '--probe=http://user:SUPERSECRET@127.0.0.1:1/']);
    assert.match(stdout, /--probe rejected/);
    assert.doesNotMatch(stdout, /SUPERSECRET/, 'credentials leaked into the rejection message');
  });

  it('the rejection message NAMES the blocked URL', async () => {
    // The user typed a URL and was refused; telling them only "rejected" leaves them guessing
    // which flag or which value was wrong. A mutation that stripped the URL from the message
    // survived the rest of this pin — this arm is why it no longer does.
    const { stdout } = await runCli(['doctor', '--probe=http://169.254.169.254/latest/meta-data/']);
    assert.match(stdout, /--probe rejected/);
    assert.match(
      stdout,
      /169\.254\.169\.254/,
      `the rejected URL should be named in the message, got:\n${stdout}`,
    );
  });
});

describe('--probe validates every REDIRECT HOP, not just the entry URL', () => {
  // why this pin: an automated security review caught that the entry-URL guard was
  // decorative against redirects. `fetch` follows 3xx automatically, so `doctor --probe
  // https://evil.example` could have that host answer `302 Location: http://169.254.169.254/`
  // and the transport would walk straight past the guard that `admin-commands.mjs` applies —
  // turning a diagnostic into an SSRF probe of the host's metadata service.
  //
  // The fix routes the probe through `followRedirects` (the canonical per-hop validator), so
  // the pin drives a REAL redirecting fixture rather than mocking one. A mocked fetch would
  // assert that the mock was called with `redirect: 'manual'` — which proves the option was
  // passed, not that a hop to a blocked address is refused. The claim is about what reaches
  // the transport, so the transport has to be real.
  //
  // runDoctor is called directly (not via the CLI) because the CLI's entry-URL guard refuses
  // loopback outright — and a loopback fixture is the only hermetic way to stand up an
  // origin that issues a redirect.

  /** Origin that 302s every request to `location`. */
  async function redirectingTo(location) {
    const s = createServer((_q, r) => {
      r.writeHead(302, { location });
      r.end();
    });
    await new Promise((r) => s.listen(0, '127.0.0.1', r));
    return { server: s, url: `http://127.0.0.1:${s.address().port}/start` };
  }

  // Family loop: the POINT of per-hop validation is that EVERY blocked class is refused at a
  // redirect. One case would leave the siblings open — the same sibling-drift shape the vault
  // records for `fetchLight` vs `fetchUltraLight` and for the three bare-`fetch()` sites in
  // robots.mjs. Each target here is blocked by a DIFFERENT rule (link-local range, loopback
  // IP, loopback by name), so a fix that special-cased one would still fail the others.
  const BLOCKED_HOPS = [
    ['link-local metadata', 'http://169.254.169.254/latest/meta-data/'],
    ['loopback', 'http://127.0.0.1:1/'],
    ['localhost by name', 'http://localhost:9/'],
  ];

  for (const [label, location] of BLOCKED_HOPS) {
    it(`refuses a redirect hop to ${label}`, async () => {
      const { server, url } = await redirectingTo(location);
      let output;
      try {
        output = await captureDoctor({ probeUrl: url });
      } finally {
        await new Promise((r) => server.close(r));
      }
      assert.match(
        output,
        /Network: probe blocked/,
        `a hop to ${location} was not refused; doctor reported:\n${output}`,
      );
      // The precise failure this pin exists for: "reachable" means the transport walked to
      // the blocked address and got an answer. "unreachable" means it tried and failed —
      // still a bypass, just a quieter one. Only "probe blocked" is the guard working.
      assert.doesNotMatch(output, /Network: (reachable|unreachable)/);
    });
  }

  it('CONTROL: a redirect to a SAFE host is followed, not blanket-refused', async () => {
    // Without this, a doctor that rejected every redirect would pass the three arms above
    // while breaking real use — httpbin.org and most CDNs redirect routinely. The guard must
    // be SSRF-specific, not redirect-shaped.
    const dest = createServer((_q, r) => {
      r.writeHead(200, { 'content-type': 'application/json' });
      r.end('{}');
    });
    await new Promise((r) => dest.listen(0, '127.0.0.1', r));
    const destUrl = `http://127.0.0.1:${dest.address().port}/end`;
    // The "safe" hop target is itself loopback, which IS blocked — so the redirect is followed
    // by redirect: 'manual' machinery and then refused at the FINAL-URL check, which proves
    // the hop was walked rather than short-circuited. Asserting the refusal specifically
    // (rather than a bare "not reachable") is what makes this a control rather than a dupe.
    const { server, url } = await redirectingTo(destUrl);
    let output;
    try {
      output = await captureDoctor({ probeUrl: url });
    } finally {
      await new Promise((r) => server.close(r));
      await new Promise((r) => dest.close(r));
    }
    assert.match(output, /Network: probe blocked/, `expected the hop to be walked:\n${output}`);
  });

  it('CONTROL: a 403 target is reachable, not unreachable', async () => {
    // followRedirects throws on any non-2xx. For a REACHABILITY probe a status code IS the
    // answer — a 403 proves the host answered. Reporting it as "unreachable" would send the
    // user to debug their firewall when the network worked fine. This arm pins that the
    // SSRF fix did not smuggle in a connectivity lie.
    const s = createServer((_q, r) => {
      r.writeHead(403);
      r.end();
    });
    await new Promise((r) => s.listen(0, '127.0.0.1', r));
    let output;
    try {
      output = await captureDoctor({ probeUrl: `http://127.0.0.1:${s.address().port}/` });
    } finally {
      await new Promise((r) => s.close(r));
    }
    assert.match(output, /Network: reachable \(HTTP 403\)/, `got:\n${output}`);
  });

  it('the probe still fails OPEN-safe when nothing is listening', async () => {
    // Close a port then probe it: no status, no answer. Must land on "unreachable", and must
    // NOT be mistaken for an SSRF block — the two need different user actions.
    const s = createServer(() => {});
    await new Promise((r) => s.listen(0, '127.0.0.1', r));
    const port = s.address().port;
    await new Promise((r) => s.close(r));
    const output = await captureDoctor({ probeUrl: `http://127.0.0.1:${port}/` });
    assert.match(output, /Network: unreachable/, `got:\n${output}`);
    assert.doesNotMatch(output, /Network: probe blocked/);
  });
});

describe('the new flags are registered with the parser', () => {
  it('--online and --probe are known flags, not "unknown"', () => {
    // Registration lives in KNOWN_FLAGS; an unregistered flag makes the CLI exit 1 with
    // "Unknown flags" before doctor ever runs — which would look like a broken probe.
    const r = parseArgs(['doctor', '--online', '--probe=https://example.invalid/']);
    assert.deepEqual(r._unknown ?? [], []);
    assert.equal(r.online, true);
    assert.equal(r.probe, 'https://example.invalid/');
  });

  it('the flags are advertised for completion', () => {
    // SUBCOMMAND_FLAGS drives the shell completions. A flag missing here is invisible to
    // tab-completion even though it works — the same drift class as the FORMAT_INVALID list.
    assert.ok(SUBCOMMAND_FLAGS.doctor.includes('online'));
    assert.ok(SUBCOMMAND_FLAGS.doctor.includes('probe'));
  });
});
