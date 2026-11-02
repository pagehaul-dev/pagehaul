// SPDX-License-Identifier: MIT
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVE_MJS = join(__dirname, 'serve.mjs');

const fixture = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const delay = parseInt(url.searchParams.get('delay') || '0', 10);
  const respond = () => {
    res.writeHead(200, { 'content-type': 'text/html' });
    const prose = 'The quick brown fox jumps over the lazy dog near the riverbank. '.repeat(60);
    res.end('<html><head><title>test</title></head><body><p>' + prose + '</p></body></html>');
  };
  if (delay > 0) setTimeout(respond, delay);
  else respond();
});
await new Promise((r) => fixture.listen(18599, '127.0.0.1', r));
console.log('Fixture server started on 18599');

const port = 18600;
const serveProc = spawn(process.execPath, [SERVE_MJS], {
  env: {
    ...process.env,
    PAGEHAUL_HOST: '127.0.0.1',
    PAGEHAUL_PORT: String(port),
    PAGEHAUL_SSRF_BYPASS: '1',
    NODE_ENV: 'test',
    PAGEHAUL_RATE_MAX: '1000',
    PAGEHAUL_DISABLE_DOMAIN_RATE: '1',
    PAGEHAUL_CACHE_DISABLE: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

function waitForLine(proc, pattern, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      proc.stdout.off('data', onData);
      proc.stderr.off('data', onData);
      reject(new Error('timeout waiting for ' + pattern));
    }, timeoutMs);
    function onData(chunk) {
      if (!pattern.test(chunk.toString())) return;
      clearTimeout(timer);
      proc.stdout.off('data', onData);
      proc.stderr.off('data', onData);
      resolve();
    }
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
  });
}

await waitForLine(serveProc, /listening on http:\/\/127\.0\.0\.1/);
console.log('Serve started on', port);

// Test crawl with timeout
const targetUrl = 'http://127.0.0.1:18599/?delay=2000';
const crawlUrl =
  'http://127.0.0.1:' + port + '/crawl?url=' + encodeURIComponent(targetUrl) + '&timeout=1';
console.log('Requesting:', crawlUrl);

const res = await fetch(crawlUrl);
console.log('Status:', res.status);
const text = await res.text();
console.log('Response length:', text.length);
console.log('Response:', text.substring(0, 3000));

serveProc.kill();
fixture.close();
