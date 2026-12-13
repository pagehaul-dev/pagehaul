// SPDX-License-Identifier: MIT
// ─── XHR/FETCH RESPONSE CAPTURE ─────────────────────────────────────────────
// Captures XHR/fetch responses during browser-tier scraping.
// Why: SPAs load data via XHR — page HTML is empty shell but API responses
// contain actual content. opt-in via --capture-xhr flag.
// ponytail: accumulator pattern — xhrSink array threaded through options,
// preserves autoEscalate's string-return contract (zero callers break).

import { validateUrl, redactUrl } from './ssrf.mjs';

/**
 * Create an XHR/fetch response capture instance.
 * @param {Object} [opts]
 * @param {number} [opts.maxResponses=50] - Max captured responses
 * @param {number} [opts.maxBodyBytes=1048576] - Max total body bytes (1MB)
 * @returns {{ attach: (page: Page) => void, getResults: () => Array<{url: string, status: number, body: string}> }}
 */
export function createXhrCapture(opts = {}) {
  const { maxResponses = 50, maxBodyBytes = 1048576 } = opts;
  const results = [];
  let totalBytes = 0;

  return {
    attach(page) {
      page.on('response', async (response) => {
        if (results.length >= maxResponses) return;
        const url = response.url();
        // SEC: only capture XHR/fetch requests, not document/stylesheet/script/image
        const type = response.request().resourceType();
        if (type !== 'xhr' && type !== 'fetch') return;
        // SEC: validate URL against SSRF before capturing — DNS failures
        // (validateUrl throws) are caught below so one bad URL skips instead
        // of surfacing as an unhandled rejection that kills the capture batch.
        try {
          if (!(await validateUrl(url))) return;
          const contentType = response.headers()['content-type'] || '';
          if (
            !contentType.includes('json') &&
            !contentType.includes('xml') &&
            !contentType.includes('text/plain')
          )
            return;
          // SEC: check content-length BEFORE buffering to prevent OOM
          // Fail-closed: skip when content-length is absent (chunked encoding)
          const contentLength = Number(response.headers()['content-length']);
          if (!contentLength || contentLength > maxBodyBytes - totalBytes) return;
          const body = await response.text();
          // SEC: re-check after buffering — race window between pre-check and text()
          const bodyBytes = Buffer.byteLength(body, 'utf8');
          if (totalBytes + bodyBytes > maxBodyBytes) return;
          totalBytes += bodyBytes;
          results.push({
            url: redactUrl(url), // SEC: always redact — URLs may carry tokens/PII
            status: response.status(),
            body,
          });
        } catch {
          /* response body unavailable — skip */
        }
      });
    },
    getResults() {
      return results;
    },
  };
}
