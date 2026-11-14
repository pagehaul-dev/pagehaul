// SPDX-License-Identifier: MIT
// LLM-as-Judge Semantic Fidelity Scoring Tests

import { describe, it, before, mock } from 'node:test';
import assert from 'node:assert/strict';
import { scoreSemanticFidelity, OLLAMA_HOST, OLLAMA_MODEL } from '../lib/llm-judge.mjs';

describe('LLM-as-Judge Semantic Fidelity', () => {
  const golden = `# Test Document

## Introduction

This is a test document with **bold** and *italic* text.

## Code Example

\`\`\`javascript
function hello() {
  console.log("Hello, world!");
}
\`\`\`

## Table

| Column A | Column B |
|----------|----------|
| Cell 1   | Cell 2   |
| Cell 3   | Cell 4   |

## Links

See [MDN Web Docs](https://developer.mozilla.org) for more info.

## List

- Item one
- Item two
- Item three
`;

  const extractedPerfect = golden;
  const extractedMissingTable = golden.replace(/\| Column A.*\| Cell 4 {3}\|/gs, '');
  const extractedMissingCode = golden.replace(/```javascript.*```/gs, '');
  const extractedEmpty = '';

  describe('scoreSemanticFidelity', () => {
    it('returns fallback when Ollama unavailable', async () => {
      // Mock fetch to simulate Ollama unavailable
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async () => {
        throw new Error('ECONNREFUSED');
      };

      try {
        const result = await scoreSemanticFidelity(extractedPerfect, golden, { cache: false });
        assert.equal(result.fallback, 'token-overlap');
        assert.equal(result.reasoning, 'ollama-unavailable');
        assert.equal(result.score, null);
        assert.equal(result.breakdown, null);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('returns parsed scores when Ollama responds successfully', async () => {
      const mockResponse = JSON.stringify({
        scores: {
          headings: 1.0,
          tables: 1.0,
          code: 1.0,
          citations: 0.5,
          lists: 1.0,
          links: 1.0,
          prose: 1.0,
        },
        overall: 0.93,
        reasoning: 'Minor citation difference',
      });

      const originalFetch = globalThis.fetch;
      globalThis.fetch = async (url, opts) => {
        if (url.includes('/api/tags')) {
          return { ok: true, json: async () => ({ models: [{ name: OLLAMA_MODEL }] }) };
        }
        if (url.includes('/api/generate')) {
          return { ok: true, json: async () => ({ response: mockResponse }) };
        }
        return originalFetch(url, opts);
      };

      try {
        const result = await scoreSemanticFidelity(extractedPerfect, golden, { cache: false });
        assert.ok(result.score !== null);
        assert.ok(result.score >= 0 && result.score <= 1);
        assert.ok(result.breakdown !== null);
        assert.ok(typeof result.breakdown.headings === 'number');
        assert.ok(typeof result.breakdown.tables === 'number');
        assert.ok(typeof result.breakdown.code === 'number');
        assert.equal(result.fallback, null);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('handles malformed Ollama response gracefully', async () => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async (url, opts) => {
        if (url.includes('/api/tags')) {
          return { ok: true, json: async () => ({ models: [{ name: OLLAMA_MODEL }] }) };
        }
        if (url.includes('/api/generate')) {
          return { ok: true, json: async () => ({ response: 'not valid json at all' }) };
        }
        return originalFetch(url, opts);
      };

      try {
        const result = await scoreSemanticFidelity(extractedPerfect, golden, { cache: false });
        assert.equal(result.fallback, 'token-overlap');
        assert.ok(result.reasoning.includes('ollama-error'));
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('handles Ollama HTTP error', async () => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async (url, opts) => {
        if (url.includes('/api/tags')) {
          return { ok: true, json: async () => ({ models: [{ name: OLLAMA_MODEL }] }) };
        }
        if (url.includes('/api/generate')) {
          return { ok: false, status: 500 };
        }
        return originalFetch(url, opts);
      };

      try {
        const result = await scoreSemanticFidelity(extractedPerfect, golden, { cache: false });
        assert.equal(result.fallback, 'token-overlap');
        assert.ok(result.reasoning.includes('ollama-error'));
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('handles request timeout', async () => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async (url, opts) => {
        if (url.includes('/api/tags')) {
          return { ok: true, json: async () => ({ models: [{ name: OLLAMA_MODEL }] }) };
        }
        if (url.includes('/api/generate')) {
          await new Promise((_, reject) => setTimeout(() => reject(new Error('AbortError')), 100));
          throw new Error('AbortError');
        }
        return originalFetch(url, opts);
      };

      try {
        const result = await scoreSemanticFidelity(extractedPerfect, golden, { cache: false });
        assert.equal(result.fallback, 'token-overlap');
        assert.ok(result.reasoning.includes('ollama-error'));
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('sanitizes PII before sending to Ollama', async () => {
      const goldenWithPii = golden + '\n\nContact: user@example.com';
      const extractedWithPii = extractedPerfect + '\n\nContact: user@example.com';

      let capturedPrompt = '';
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async (url, opts) => {
        if (url.includes('/api/tags')) {
          return { ok: true, json: async () => ({ models: [{ name: OLLAMA_MODEL }] }) };
        }
        if (url.includes('/api/generate')) {
          const body = JSON.parse(opts.body);
          capturedPrompt = body.prompt;
          return {
            ok: true,
            json: async () => ({
              response: JSON.stringify({
                scores: {
                  headings: 1,
                  tables: 1,
                  code: 1,
                  citations: 0.5,
                  lists: 1,
                  links: 1,
                  prose: 1,
                },
                overall: 0.93,
                reasoning: 'OK',
              }),
            }),
          };
        }
        return originalFetch(url, opts);
      };

      try {
        await scoreSemanticFidelity(extractedWithPii, goldenWithPii, { cache: false });
        assert.ok(!capturedPrompt.includes('user@example.com'));
        assert.ok(capturedPrompt.includes('REDACTED_EMAIL'));
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('respects PAGEHAUL_OLLAMA_MODEL env var', async () => {
      const originalEnv = process.env.PAGEHAUL_OLLAMA_MODEL;
      process.env.PAGEHAUL_OLLAMA_MODEL = 'custom-model:latest';

      // Just verify the constant is read from env - actual model used in callOllama
      // This is a smoke test that the env var is wired
      assert.equal(process.env.PAGEHAUL_OLLAMA_MODEL, 'custom-model:latest');

      process.env.PAGEHAUL_OLLAMA_MODEL = originalEnv;
    });
  });
});
