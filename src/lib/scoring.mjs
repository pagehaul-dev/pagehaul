// SPDX-License-Identifier: MIT
/**
 * Benchmark Infrastructure — Content Recall Scoring & Golden File Workflow
 *
 * This module is NOT part of the public API and is NOT shipped in the npm package.
 * It is used exclusively by the benchmark suite (benchmark/run-pagehaul-phase1.mjs,
 * benchmark/harness.mjs) for content recall scoring against golden files.
 *
 * Exports:
 * - Similarity algorithms: jaccard, cosine, levenshtein, tokenize
 * - Content recall scoring: scoreContentRecall, sanitizeForGolden
 * - Golden file workflow: saveGolden, loadGolden, compareGolden, rebaselineGolden
 */

import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, realpath } from 'node:fs/promises';
import { resolve, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PagehaulError,
  INVALID_SCORING_METHOD,
  INVALID_SITE_ID,
  PATH_TRAVERSAL,
} from './errors.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const GOLDEN_DIR = resolve(__dirname, '../../benchmark/golden');

const SITE_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
const TIER_PATTERN = /^[a-zA-Z0-9_-]+$/;

const STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'and',
  'or',
  'but',
  'in',
  'on',
  'at',
  'to',
  'for',
  'of',
  'with',
  'by',
  'from',
  'up',
  'about',
  'into',
  'through',
  'during',
  'before',
  'after',
  'above',
  'below',
  'between',
  'among',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'being',
  'have',
  'has',
  'had',
  'do',
  'does',
  'did',
  'will',
  'would',
  'could',
  'should',
  'may',
  'might',
  'must',
  'can',
  'this',
  'that',
  'these',
  'those',
  'i',
  'you',
  'he',
  'she',
  'it',
  'we',
  'they',
  'what',
  'which',
  'who',
  'whom',
  'whose',
  'where',
  'when',
  'why',
  'how',
]);

function tokenize(text) {
  if (!text || typeof text !== 'string') return [];
  const matches = text.toLowerCase().match(/\w+/g) || [];
  return matches.filter((token) => token.length > 1 && !STOP_WORDS.has(token));
}

function jaccard(a, b) {
  const setA = new Set(tokenize(a));
  const setB = new Set(tokenize(b));

  if (setA.size === 0 && setB.size === 0) return 1;
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection++;
  }

  const union = setA.size + setB.size - intersection;
  return intersection / union;
}

function cosine(a, b) {
  const tokensA = tokenize(a);
  const tokensB = tokenize(b);

  if (tokensA.length === 0 && tokensB.length === 0) return 1;
  if (tokensA.length === 0 || tokensB.length === 0) return 0;

  const freqA = {};
  const freqB = {};

  for (const token of tokensA) freqA[token] = (freqA[token] || 0) + 1;
  for (const token of tokensB) freqB[token] = (freqB[token] || 0) + 1;

  const allTokens = new Set([...Object.keys(freqA), ...Object.keys(freqB)]);

  let dotProduct = 0;
  let magA = 0;
  let magB = 0;

  for (const token of allTokens) {
    const a = freqA[token] || 0;
    const b = freqB[token] || 0;
    dotProduct += a * b;
    magA += a * a;
    magB += b * b;
  }

  if (magA === 0 || magB === 0) return 0;

  return dotProduct / (Math.sqrt(magA) * Math.sqrt(magB));
}

function levenshtein(a, b) {
  const s1 = tokenize(a).join(' ');
  const s2 = tokenize(b).join(' ');

  if (s1 === s2) return 1;
  if (s1.length === 0) return s2.length === 0 ? 1 : 0;
  if (s2.length === 0) return 0;

  const len1 = s1.length;
  const len2 = s2.length;

  const dp = new Array(len2 + 1).fill(0).map((_, i) => i);

  for (let i = 1; i <= len1; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= len2; j++) {
      const temp = dp[j];
      if (s1[i - 1] === s2[j - 1]) {
        dp[j] = prev;
      } else {
        dp[j] = 1 + Math.min(prev, dp[j], dp[j - 1]);
      }
      prev = temp;
    }
  }

  const maxLen = Math.max(len1, len2);
  return 1 - dp[len2] / maxLen;
}

function scoreContentRecall(actual, expected, method = 'jaccard', recallThreshold = 0.85) {
  let score;
  switch (method) {
    case 'jaccard':
      score = jaccard(actual, expected);
      break;
    case 'cosine':
      score = cosine(actual, expected);
      break;
    case 'levenshtein':
      score = levenshtein(actual, expected);
      break;
    default:
      throw new PagehaulError(INVALID_SCORING_METHOD, `Unknown scoring method: ${method}`);
  }

  return {
    score: Number(score.toFixed(4)),
    method,
    threshold: recallThreshold,
    passed: score >= recallThreshold,
    metadata: {
      actualLength: actual.length,
      expectedLength: expected.length,
    },
  };
}

function sanitizeForGolden(text) {
  if (!text || typeof text !== 'string') return text;

  return text
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g, 'REDACTED_EMAIL')
    .replace(/Bearer\s+\S+/gi, 'REDACTED_BEARER')
    .replace(/sk-\w{32,}/g, 'REDACTED_APIKEY')
    .replace(/api[_-]?key\s*[:=]\s*\S+/gi, 'REDACTED_APIKEY')
    .replace(/token[_-]?\s*[:=]\s*\S+/gi, 'REDACTED_TOKEN')
    .replace(/password[_-]?\s*[:=]\s*\S+/gi, 'REDACTED_PASSWORD')
    .replace(/secret[_-]?\s*[:=]\s*\S+/gi, 'REDACTED_SECRET');
}

async function ensureGoldenDir() {
  await mkdir(GOLDEN_DIR, { recursive: true });
}

function computeHash(text) {
  return `sha256:${createHash('sha256').update(text).digest('hex')}`;
}

async function getGoldenPath(siteId, tier) {
  if (!SITE_ID_PATTERN.test(siteId) || !TIER_PATTERN.test(tier)) {
    throw new PagehaulError(
      INVALID_SITE_ID,
      'Invalid siteId or tier: only alphanumeric, hyphen, underscore allowed',
    );
  }
  const path = resolve(GOLDEN_DIR, `${siteId}-${tier}.golden.json`);
  try {
    const realGoldenDir = await realpath(GOLDEN_DIR);
    const realPath = await realpath(path);
    if (!realPath.startsWith(realGoldenDir + sep)) {
      throw new PagehaulError(PATH_TRAVERSAL, 'Path traversal attempt detected');
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    const realGoldenDir = await realpath(GOLDEN_DIR);
    if (!path.startsWith(realGoldenDir + sep)) {
      throw new PagehaulError(PATH_TRAVERSAL, 'Path traversal attempt detected', { cause: err });
    }
  }
  return path;
}

export { getGoldenPath };

export async function saveGolden(siteId, tier, text, metadata = {}) {
  await ensureGoldenDir();
  const sanitized = sanitizeForGolden(text);
  const hash = computeHash(sanitized);
  const golden = {
    version: 1,
    hash,
    text: sanitized,
    metadata: { ...metadata, originalLength: text.length, sanitizedLength: sanitized.length },
    created: new Date().toISOString(),
  };
  const path = await getGoldenPath(siteId, tier);
  await writeFile(path, JSON.stringify(golden, null, 2));
  return golden;
}

export async function loadGolden(siteId, tier) {
  try {
    const path = await getGoldenPath(siteId, tier);
    const content = await readFile(path, 'utf8');
    return JSON.parse(content);
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

export async function compareGolden(actual, golden) {
  if (!golden) {
    return {
      score: 0,
      method: 'none',
      threshold: 0,
      passed: false,
      metadata: {},
      hashMatch: false,
    };
  }

  const result = scoreContentRecall(
    actual,
    golden.text,
    'jaccard',
    golden.metadata?.recallThreshold || 0.85,
  );
  const actualHash = computeHash(sanitizeForGolden(actual));
  return {
    ...result,
    hashMatch: actualHash === golden.hash,
  };
}

export async function rebaselineGolden(siteId, tier, newText, metadata = {}) {
  const existing = await loadGolden(siteId, tier);
  const newVersion = (existing?.version || 0) + 1;
  await ensureGoldenDir();
  const sanitized = sanitizeForGolden(newText);
  const hash = computeHash(sanitized);
  const golden = {
    version: newVersion,
    hash,
    text: sanitized,
    metadata: {
      ...existing?.metadata,
      ...metadata,
      originalLength: newText.length,
      sanitizedLength: sanitized.length,
    },
    created: new Date().toISOString(),
  };
  const path = await getGoldenPath(siteId, tier);
  await writeFile(path, JSON.stringify(golden, null, 2));
  return golden;
}

// LLM-as-Judge integration
import { scoreSemanticFidelity } from './llm-judge.mjs';

export async function scoreContentRecallWithLLM(
  actual,
  expected,
  method = 'jaccard',
  recallThreshold = 0.85,
) {
  const tokenResult = scoreContentRecall(actual, expected, method, recallThreshold);

  const semanticResult = await scoreSemanticFidelity(actual, expected);

  return {
    ...tokenResult,
    semanticFidelity: semanticResult,
    combinedScore:
      semanticResult.score !== null
        ? Number((tokenResult.score * 0.4 + semanticResult.score * 0.6).toFixed(4))
        : tokenResult.score,
  };
}

export {
  tokenize,
  jaccard,
  cosine,
  levenshtein,
  scoreContentRecall,
  sanitizeForGolden,
  scoreSemanticFidelity,
};
