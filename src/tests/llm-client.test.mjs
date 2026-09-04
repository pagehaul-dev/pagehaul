// SPDX-License-Identifier: MIT
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { getLlmConfig } from '../lib/llm-client.mjs';

describe('getLlmConfig', () => {
  const savedEnv = {};

  beforeEach(() => {
    savedEnv.PAGEHAUL_LLM_URL = process.env.PAGEHAUL_LLM_URL;
    savedEnv.PAGEHAUL_LLM_KEY = process.env.PAGEHAUL_LLM_KEY;
    savedEnv.PAGEHAUL_LLM_MODEL = process.env.PAGEHAUL_LLM_MODEL;
  });

  afterEach(() => {
    for (const key of ['PAGEHAUL_LLM_URL', 'PAGEHAUL_LLM_KEY', 'PAGEHAUL_LLM_MODEL']) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  it('returns defaults when no env vars set', () => {
    delete process.env.PAGEHAUL_LLM_URL;
    delete process.env.PAGEHAUL_LLM_KEY;
    delete process.env.PAGEHAUL_LLM_MODEL;
    const config = getLlmConfig();
    assert.equal(config.endpoint, 'https://api.openai.com/v1/chat/completions');
    assert.equal(config.apiKey, '');
    assert.equal(config.model, 'gpt-4o-mini');
  });

  it('uses env vars when set', () => {
    process.env.PAGEHAUL_LLM_URL = 'http://localhost:11434/v1/chat/completions';
    process.env.PAGEHAUL_LLM_KEY = 'test-key';
    process.env.PAGEHAUL_LLM_MODEL = 'llama3';
    const config = getLlmConfig();
    assert.equal(config.endpoint, 'http://localhost:11434/v1/chat/completions');
    assert.equal(config.apiKey, 'test-key');
    assert.equal(config.model, 'llama3');
  });
});

describe('callLlm', () => {
  it('throws EXTRACTION_FAILED when apiKey is empty', async () => {
    const { callLlm } = await import('../lib/llm-client.mjs');
    await assert.rejects(
      () =>
        callLlm({
          endpoint: 'http://example.com',
          apiKey: '',
          model: 'test',
          prompt: 'hi',
          html: '<p>test</p>',
        }),
      { message: /requires PAGEHAUL_LLM_KEY/ },
    );
  });

  it('throws EXTRACTION_FAILED when apiKey is undefined', async () => {
    const { callLlm } = await import('../lib/llm-client.mjs');
    await assert.rejects(
      () =>
        callLlm({
          endpoint: 'http://example.com',
          apiKey: undefined,
          model: 'test',
          prompt: 'hi',
          html: '<p>test</p>',
        }),
      { message: /requires PAGEHAUL_LLM_KEY/ },
    );
  });

  it('rejects SSRF-internal endpoint via assertUrlSafe', async () => {
    const { callLlm } = await import('../lib/llm-client.mjs');
    // assertUrlSafe throws for internal IPs (169.254.x.x = metadata endpoint)
    await assert.rejects(() =>
      callLlm({
        endpoint: 'http://169.254.169.254/latest/meta-data',
        apiKey: 'test-key',
        model: 'test',
        prompt: 'hi',
        html: '<p>test</p>',
        // _fetch should never be called — assertUrlSafe throws first
        _fetch: () => {
          throw new Error('_fetch should not be called');
        },
      }),
    );
  });

  it('uses _fetch injection seam and returns parsed text', async () => {
    const { callLlm } = await import('../lib/llm-client.mjs');
    // Mock SSE response body
    const sseData = 'data: {"choices":[{"delta":{"content":"hello world"}}]}\n\ndata: [DONE]\n\n';
    const mockFetch = async () => ({
      ok: true,
      headers: { get: () => null },
      body: {
        getReader: () => {
          const decoder = new TextEncoder();
          const encoded = decoder.encode(sseData);
          let read = false;
          return {
            read: async () => {
              if (!read) {
                read = true;
                return { done: false, value: encoded };
              }
              return { done: true, value: undefined };
            },
          };
        },
      },
    });

    const result = await callLlm({
      endpoint: 'https://example.com/v1/chat/completions',
      apiKey: 'test-key',
      model: 'test',
      prompt: 'hi',
      html: '<p>test</p>',
      _fetch: mockFetch,
    });
    assert.equal(result.text, 'hello world');
  });

  it('sanitizes API key from error messages', async () => {
    const { callLlm } = await import('../lib/llm-client.mjs');
    const mockFetch = async () => ({
      ok: false,
      status: 401,
      headers: { get: () => null },
      text: async () => 'Invalid Bearer sk-test-abcdef1234567890',
    });

    await assert.rejects(
      () =>
        callLlm({
          endpoint: 'https://example.com/v1/chat/completions',
          apiKey: 'test-key',
          model: 'test',
          prompt: 'hi',
          html: '<p>test</p>',
          _fetch: mockFetch,
        }),
      (err) => {
        // API key must not appear in error message
        assert.ok(!err.message.includes('sk-test-abcdef1234567890'), 'API key leaked in error');
        return true;
      },
    );
  });
});
