// SPDX-License-Identifier: MIT
/**
 * LLM-as-Judge Semantic Fidelity Scoring
 *
 * Compares extracted Markdown against ground-truth golden on semantic dimensions.
 * LOCAL-ONLY: Only connects to Ollama on localhost. Redacts PII/credentials before sending.
 * OPTIONAL: If Ollama unavailable, returns { score: null, breakdown: null, reasoning: 'ollama-unavailable', fallback: 'token-overlap' }
 */

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { sanitizeForGolden } from './scoring.mjs';
import { redactUrlsInText } from './ssrf.mjs';

// Score cache: file-backed, 24h TTL. Avoids re-judging identical content.
const CACHE_DIR = resolve(homedir(), '.pagehaul', 'llm-judge-cache');
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function cacheKey(extracted, golden) {
  return createHash('sha256')
    .update(extracted + '\n---\n' + golden)
    .digest('hex');
}

async function readCache(key) {
  try {
    const cachePath = join(CACHE_DIR, `${key}.json`);
    const raw = await readFile(cachePath, 'utf8');
    const entry = JSON.parse(raw);
    if (Date.now() - entry.timestamp < CACHE_TTL_MS) {
      return entry.result;
    }
  } catch {
    // Cache miss or expired — fall through
  }
  return null;
}

async function writeCache(key, result) {
  try {
    await mkdir(CACHE_DIR, { recursive: true });
    const cachePath = join(CACHE_DIR, `${key}.json`);
    await writeFile(cachePath, JSON.stringify({ timestamp: Date.now(), result }), 'utf8');
  } catch {
    // Cache write failure is non-fatal
  }
}

// Intentional SSRF bypass: a localhost-only, hardcoded Ollama endpoint that is
// never derived from user input. Out of scope for validateUrl — must stay
// localhost-hardcoded; do not parameterize from config or CLI.
const OLLAMA_HOST = 'http://localhost:11434';
const OLLAMA_MODEL = process.env.PAGEHAUL_OLLAMA_MODEL || 'llama3.1:8b';
const REQUEST_TIMEOUT_MS = 30000;

const JUDGE_PROMPT = `You are a precise content extraction evaluator. Compare the EXTRACTED content against the GOLDEN (ground truth) content and score semantic fidelity on a 0-1 scale.

DIMENSIONS TO SCORE (each 0-1):
- headings: Hierarchy and presence of headings preserved
- tables: Table structure, headers, and data cells preserved
- code: Code blocks, inline code, and syntax preserved
- citations: Citation markers and reference lists preserved
- lists: Ordered/unordered list structure and items preserved
- links: Link text and URLs preserved
- prose: Narrative flow and paragraph structure preserved

Return ONLY valid JSON:
{
  "scores": {
    "headings": 0.0,
    "tables": 0.0,
    "code": 0.0,
    "citations": 0.0,
    "lists": 0.0,
    "links": 0.0,
    "prose": 0.0
  },
  "overall": 0.0,
  "reasoning": "Brief explanation of key differences"
}

GOLDEN:
{{GOLDEN}}

EXTRACTED:
{{EXTRACTED}}`;

async function checkOllamaAvailable() {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(`${OLLAMA_HOST}/api/tags`, { signal: controller.signal });
    clearTimeout(timeout);
    return res.ok;
  } catch {
    return false;
  }
}

async function callOllama(prompt) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(`${OLLAMA_HOST}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        prompt,
        stream: false,
        options: { temperature: 0.1, num_predict: 512 },
      }),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) {
      throw new Error(`Ollama HTTP ${res.status}`);
    }

    const data = await res.json();
    return data.response?.trim() || '';
  } catch (err) {
    clearTimeout(timeout);
    if (err.name === 'AbortError') {
      throw new Error('Ollama request timeout', { cause: err });
    }
    throw err;
  }
}

function parseJudgeResponse(response) {
  try {
    const jsonStart = response.indexOf('{');
    const jsonEnd = response.lastIndexOf('}') + 1;
    if (jsonStart === -1 || jsonEnd === 0) {
      throw new Error('No JSON object found in response');
    }
    const json = response.slice(jsonStart, jsonEnd);
    const parsed = JSON.parse(json);

    if (!parsed.scores || typeof parsed.overall !== 'number') {
      throw new Error('Invalid response structure');
    }

    return {
      scores: parsed.scores,
      overall: Math.max(0, Math.min(1, parsed.overall)),
      reasoning: parsed.reasoning || '',
    };
  } catch (err) {
    throw new Error(`Failed to parse judge response: ${redactUrlsInText(err.message)}`, {
      cause: err,
    });
  }
}

/**
 * sanitizeForJudge — body-text PII redaction applied BEFORE sending to Ollama.
 * Delegates to sanitizeForGolden (emails, bearer, API keys, passwords, secrets)
 * and additionally strips JWTs and URL query strings via redactUrlsInText.
 * Does NOT redact structural markdown (headings, code fences, tables, lists, citations).
 */
export function sanitizeForJudge(text) {
  if (!text || typeof text !== 'string') return text;
  let sanitized = sanitizeForGolden(text);
  // JWT-like patterns
  sanitized = sanitized.replace(
    /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
    'REDACTED_JWT',
  );
  // URL query strings and userinfo (via redactUrlsInText)
  sanitized = redactUrlsInText(sanitized);
  return sanitized;
}

export async function scoreSemanticFidelity(extracted, golden, opts = {}) {
  // CI injection seam: if mockJudge provided, call it instead of Ollama
  if (typeof opts.mockJudge === 'function') {
    try {
      const result = await opts.mockJudge(extracted, golden);
      return result;
    } catch (err) {
      return {
        score: null,
        breakdown: null,
        reasoning: `mock-judge-error: ${redactUrlsInText(err.message)}`,
        fallback: 'token-overlap',
      };
    }
  }

  // Check cache first (skip when opts.cache === false)
  const key = cacheKey(extracted, golden);
  if (opts.cache !== false) {
    const cached = await readCache(key);
    if (cached) {
      return cached;
    }
  }

  const available = await checkOllamaAvailable();
  if (!available) {
    const result = {
      score: null,
      breakdown: null,
      reasoning: 'ollama-unavailable',
      fallback: 'token-overlap',
    };
    // Don't cache unavailable results (Ollama may come online later)
    return result;
  }

  const sanitizedGolden = sanitizeForJudge(golden);
  const sanitizedExtracted = sanitizeForJudge(extracted);

  const prompt = JUDGE_PROMPT.replace('{{GOLDEN}}', sanitizedGolden.slice(0, 8000)).replace(
    '{{EXTRACTED}}',
    sanitizedExtracted.slice(0, 8000),
  );

  try {
    const response = await callOllama(prompt);
    const parsed = parseJudgeResponse(response);

    const result = {
      score: parsed.overall,
      breakdown: parsed.scores,
      reasoning: parsed.reasoning,
      fallback: null,
    };

    if (opts.cache !== false) {
      await writeCache(key, result);
    }
    return result;
  } catch (err) {
    return {
      score: null,
      breakdown: null,
      reasoning: `ollama-error: ${redactUrlsInText(err.message)}`,
      fallback: 'token-overlap',
    };
  }
}

export { OLLAMA_HOST, OLLAMA_MODEL, REQUEST_TIMEOUT_MS };
