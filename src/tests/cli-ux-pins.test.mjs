// SPDX-License-Identifier: MIT
// End-to-end pins for the CLI UX fixes:
//   P1: repeated --extract flags accumulate into one comma-joined spec (no last-wins overwrite)
//   P2a: CLI stdout ends with a trailing newline for every format (JSON + Markdown checked)
// Spawns the real CLI against a hermetic loopback fixture — no third-party network.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCRAPE_MJS = join(__dirname, '..', 'scrape.mjs');

const PROSE = 'The quick brown fox jumps over the lazy dog near the riverbank. '.repeat(60);
// ~4.4KB: quality.mjs scores pages against MIN_VALID_HTML_LENGTH (500); a thin page
// scores 0 and every tier escalates, so the fixture must clear the floor.
const HTML = `<html><head><title>Fixture</title></head><body><h1>Fixture Title</h1><a href="/page2">Next page</a><p>${PROSE}</p></body></html>`;

let fixture;
let port;

async function startFixture() {
  return new Promise((resolve) => {
    fixture = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(HTML);
    });
    fixture.listen(0, '127.0.0.1', () => {
      port = fixture.address().port;
      resolve();
    });
  });
}

function runCli(args, { timeout = 30000 } = {}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [SCRAPE_MJS, ...args], {
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_ENV: 'test',
        PAGEHAUL_SSRF_BYPASS: '1',
        PAGEHAUL_CACHE_DISABLE: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => resolve({ status: code, stdout: out, stderr: err }));
    setTimeout(() => p.kill(), timeout);
  });
}

const url = () => `http://127.0.0.1:${port}/`;

before(async () => {
  await startFixture();
});

after(async () => {
  fixture?.close();
});

describe('P1: repeated --extract accumulate', () => {
  it('both fields are extracted when --extract is repeated', async () => {
    const res = await runCli([
      'extract',
      url(),
      '--extract=title=h1|text',
      '--extract=link=a|href',
      '--timeout=10000',
    ]);
    assert.equal(res.status, 0, `extract exited ${res.status}: ${res.stderr}`);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.meta.fieldCount, 2, 'both specs must reach the extraction layer');
    assert.equal(parsed.fields.title.value, 'Fixture Title');
    assert.equal(parsed.fields.link.value, '/page2');
  });

  it('comma-separated syntax inside each --extract spec still works when repeated', async () => {
    const res = await runCli([
      'extract',
      url(),
      '--extract=title=h1|text,link=a|href',
      '--extract=body=p|text',
      '--timeout=10000',
    ]);
    assert.equal(res.status, 0, `extract exited ${res.status}: ${res.stderr}`);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.meta.fieldCount, 3);
    assert.ok(
      parsed.fields.body.value.includes('riverbank'),
      'body field extracted from the fixture prose',
    );
  });
});

describe('P2a: CLI stdout trailing newline', () => {
  it('scrape JSON stdout ends with newline', async () => {
    const res = await runCli(['scrape', url(), '--format=json', '--timeout=10000']);
    assert.equal(res.status, 0, `scrape exited ${res.status}: ${res.stderr}`);
    assert.ok(res.stdout.endsWith('\n'), 'scrape JSON stdout must end with newline');
    JSON.parse(res.stdout.trim()); // must still be parseable JSON
  });

  it('scrape Markdown stdout ends with newline', async () => {
    const res = await runCli(['scrape', url(), '--timeout=10000']);
    assert.equal(res.status, 0, `scrape exited ${res.status}: ${res.stderr}`);
    assert.ok(res.stdout.endsWith('\n'), 'scrape Markdown stdout must end with newline');
    // format.mjs may render the <h1> as "# Fixture Title" or split across a block
    // boundary ("# Fixture\n\n Title"); assert both fragments are present either way.
    assert.ok(
      res.stdout.includes('Fixture') && res.stdout.includes('Title'),
      'markdown body present',
    );
  });

  it('extract JSON stdout ends with newline', async () => {
    const res = await runCli(['extract', url(), '--extract=title=h1|text', '--timeout=10000']);
    assert.equal(res.status, 0, `extract exited ${res.status}: ${res.stderr}`);
    assert.ok(res.stdout.endsWith('\n'), 'extract JSON stdout must end with newline');
    JSON.parse(res.stdout.trim());
  });
});
