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
});
