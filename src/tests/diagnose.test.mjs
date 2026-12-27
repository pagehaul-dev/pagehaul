// SPDX-License-Identifier: MIT
// Diagnose command tests

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { diagnoseUrl, formatDiagnosis } from '../lib/diagnose.mjs';

// Mock browser.mjs getDiagnosisSnapshot

before(async () => {
  await import('../lib/browser.mjs');
  await import('../lib/tier-decision.mjs');
});

after(async () => {
  await import('../lib/browser.mjs');
  await import('../lib/tier-decision.mjs');
});

describe('diagnose', () => {
  describe('diagnoseUrl', () => {
    it('returns structured diagnosis with schema version', async () => {
      const result = await diagnoseUrl('https://example.com');
      assert.strictEqual(result.schemaVersion, 1);
      assert.strictEqual(result.url, 'https://example.com');
      assert.ok(result.timestamp);
      assert.ok(result.tierDecision);
      assert.ok(result.browser);
      assert.ok(result.runtime);
      assert.ok(result.config);
    });

    it('includes tier decision with escalation path', async () => {
      const result = await diagnoseUrl('https://example.com', { tier: 'auto' });
      assert.ok(result.tierDecision.requestedTier);
      assert.ok(result.tierDecision.resolvedTier);
      assert.ok(Array.isArray(result.tierDecision.escalationPath));
      assert.ok(Array.isArray(result.tierDecision.reasons));
      assert.strictEqual(typeof result.tierDecision.memoryPressure, 'boolean');
      assert.strictEqual(typeof result.tierDecision.canAdmitBrowser, 'boolean');
    });

    it('includes browser health snapshot', async () => {
      const result = await diagnoseUrl('https://example.com');
      assert.ok(result.browser.circuitBreaker);
      assert.ok(result.browser.circuitBreaker.chromium);
      assert.ok(result.browser.circuitBreaker.firefox);
      assert.ok(result.browser.circuitBreaker.cdp);
      assert.ok(result.browser.warmPool);
      assert.ok(result.browser.memory);
    });

    it('includes strategy advisor section', async () => {
      const result = await diagnoseUrl('https://example.com');
      assert.ok(result.strategyAdvisor);
      // Either has data or reports no-data
      assert.ok(result.strategyAdvisor.tier || result.strategyAdvisor.status === 'no-data');
    });

    it('includes runtime info', async () => {
      const result = await diagnoseUrl('https://example.com');
      assert.strictEqual(result.runtime.nodeVersion, process.version);
      assert.strictEqual(result.runtime.platform, process.platform);
      assert.strictEqual(result.runtime.arch, process.arch);
      assert.strictEqual(result.runtime.pid, process.pid);
      assert.ok(typeof result.runtime.rssMb === 'number');
      assert.ok(typeof result.runtime.uptimeSec === 'number');
    });

    it('includes config snapshot', async () => {
      const result = await diagnoseUrl('https://example.com');
      assert.ok(typeof result.config.maxHops === 'number');
      assert.ok(typeof result.config.maxBodySize === 'number');
      assert.strictEqual(typeof result.config.cookieJarEnabled, 'boolean');
      assert.strictEqual(typeof result.config.adBlockEnabled, 'boolean');
      assert.strictEqual(typeof result.config.dnsOverHttps, 'boolean');
      assert.strictEqual(typeof result.config.ssrfBypass, 'boolean');
    });

    it('respects forced tier option', async () => {
      const result = await diagnoseUrl('https://example.com', { tier: 'heavy' });
      assert.strictEqual(result.tierDecision.requestedTier, 'heavy');
    });

    it('respects proxy option', async () => {
      const result = await diagnoseUrl('https://example.com', { proxy: 'http://proxy:8080' });
      // Proxy is passed through options but not directly validated in dry-run
      assert.ok(result);
    });

    it('respects timeout option', async () => {
      const result = await diagnoseUrl('https://example.com', { timeout: 30000 });
      assert.ok(result);
    });
  });

  describe('ad block config — PAGEHAUL_BLOCKLIST_FILE × PAGEHAUL_AD_BLOCK_DISABLE', () => {
    const ORIG_DISABLE = process.env.PAGEHAUL_AD_BLOCK_DISABLE;
    const ORIG_PATH = process.env.PAGEHAUL_BLOCKLIST_FILE;

    function envFor(disable, path) {
      if (disable === undefined) delete process.env.PAGEHAUL_AD_BLOCK_DISABLE;
      else process.env.PAGEHAUL_AD_BLOCK_DISABLE = String(disable);
      if (path === undefined) delete process.env.PAGEHAUL_BLOCKLIST_FILE;
      else process.env.PAGEHAUL_BLOCKLIST_FILE = String(path);
    }

    after(() => {
      envFor(ORIG_DISABLE, ORIG_PATH);
    });

    it('both unset → adBlockEnabled OFF', async () => {
      envFor(undefined, undefined);
      assert.strictEqual((await diagnoseUrl('https://example.com')).config.adBlockEnabled, false);
    });

    it('blocklist set, disable unset → adBlockEnabled ON', async () => {
      envFor(undefined, '/some/blocklist');
      assert.strictEqual((await diagnoseUrl('https://example.com')).config.adBlockEnabled, true);
    });

    it('disable=1 wins even with a blocklist file → OFF', async () => {
      envFor('1', '/some/blocklist');
      assert.strictEqual((await diagnoseUrl('https://example.com')).config.adBlockEnabled, false);
    });

    it('whitespace-only blocklist path → OFF', async () => {
      envFor(undefined, '   ');
      assert.strictEqual((await diagnoseUrl('https://example.com')).config.adBlockEnabled, false);
    });
  });

  describe('formatDiagnosis', () => {
    it('formats as text by default', () => {
      const diagnosis = {
        schemaVersion: 1,
        url: 'https://example.com',
        timestamp: Date.now(),
        tierDecision: {
          requestedTier: 'auto',
          resolvedTier: 'light',
          escalationPath: ['ultralight', 'light'],
          reasons: ['Memory pressure detected'],
          memoryPressure: true,
          canAdmitBrowser: false,
        },
        browser: {
          circuitBreaker: {
            chromium: {
              state: 'closed',
              failures: 0,
              lastFailure: 0,
              halfOpenProbeInFlight: false,
            },
            firefox: { state: 'closed', failures: 0, lastFailure: 0, halfOpenProbeInFlight: false },
            cdp: { state: 'closed', failures: 0, lastFailure: 0, halfOpenProbeInFlight: false },
          },
          warmPool: {
            entries: [],
            livenessProbe: 'ok',
            ttlMs: 30000,
            maxPages: 50,
          },
          memory: {
            canAdmit: true,
            rssMb: 150,
            hysteresis: { highWatermark: 90, lowWatermark: 85, current: 75 },
          },
        },
        strategyAdvisor: { status: 'no-data', reason: 'No domain intel available' },
        runtime: {
          nodeVersion: process.version,
          platform: process.platform,
          arch: process.arch,
          pid: process.pid,
          rssMb: 150,
          uptimeSec: 100,
        },
        config: {
          maxHops: 10,
          maxBodySize: 1048576,
          sessionTtlHours: '24',
          warmPoolTtlMs: '30000',
          cookieJarEnabled: true,
          adBlockEnabled: true,
          dnsOverHttps: false,
          ssrfBypass: false,
        },
      };

      const text = formatDiagnosis(diagnosis, 'text');
      assert.ok(text.includes('pagehaul diagnose'));
      assert.ok(text.includes('URL: https://example.com'));
      assert.ok(text.includes('Tier Decision'));
      assert.ok(text.includes('Browser Health'));
      assert.ok(text.includes('Strategy Advisor'));
      assert.ok(text.includes('Runtime'));
      assert.ok(text.includes('Config'));
      assert.ok(text.includes('Resolved:   light'));
      assert.ok(text.includes('Memory Pressure: YES'));
      assert.ok(text.includes('Can Admit Browser: NO'));
    });

    it('reports Ad Block: OFF when adBlockEnabled is false', () => {
      const diagnosis = {
        schemaVersion: 1,
        url: 'https://example.com',
        timestamp: Date.now(),
        tierDecision: {
          requestedTier: 'auto',
          resolvedTier: 'light',
          escalationPath: ['ultralight', 'light'],
          reasons: [],
          memoryPressure: false,
          canAdmitBrowser: true,
        },
        browser: {
          circuitBreaker: {
            chromium: {
              state: 'closed',
              failures: 0,
              lastFailure: 0,
              halfOpenProbeInFlight: false,
            },
            firefox: { state: 'closed', failures: 0, lastFailure: 0, halfOpenProbeInFlight: false },
            cdp: { state: 'closed', failures: 0, lastFailure: 0, halfOpenProbeInFlight: false },
          },
          warmPool: { entries: [], livenessProbe: 'ok', ttlMs: 30000, maxPages: 50 },
          memory: { canAdmit: true, rssMb: 100 },
        },
        strategyAdvisor: { status: 'no-data', reason: 'No domain intel available' },
        runtime: {
          nodeVersion: process.version,
          platform: process.platform,
          arch: process.arch,
          pid: process.pid,
          rssMb: 100,
          uptimeSec: 10,
        },
        config: {
          maxHops: 10,
          maxBodySize: 1048576,
          sessionTtlHours: '24',
          warmPoolTtlMs: '30000',
          cookieJarEnabled: true,
          adBlockEnabled: false,
          dnsOverHttps: false,
          ssrfBypass: false,
        },
      };

      const text = formatDiagnosis(diagnosis, 'text');
      assert.ok(text.includes('Ad Block: OFF'));
    });

    it('formats as JSON when requested', () => {
      const diagnosis = {
        schemaVersion: 1,
        url: 'https://example.com',
        timestamp: Date.now(),
        tierDecision: {
          requestedTier: 'auto',
          resolvedTier: 'light',
          escalationPath: [],
          reasons: [],
          memoryPressure: false,
          canAdmitBrowser: true,
        },
        browser: {
          circuitBreaker: {},
          warmPool: { entries: [] },
          memory: { canAdmit: true, rssMb: 100 },
        },
        strategyAdvisor: { status: 'no-data', reason: 'No domain intel available' },
        runtime: {
          nodeVersion: 'v20.0.0',
          platform: 'linux',
          arch: 'x64',
          pid: 1,
          rssMb: 100,
          uptimeSec: 10,
        },
        config: {
          maxHops: 10,
          maxBodySize: 1048576,
          sessionTtlHours: '24',
          warmPoolTtlMs: '30000',
          cookieJarEnabled: true,
          adBlockEnabled: true,
          dnsOverHttps: false,
          ssrfBypass: false,
        },
      };

      const json = formatDiagnosis(diagnosis, 'json');
      const parsed = JSON.parse(json);
      assert.strictEqual(parsed.schemaVersion, 1);
      assert.strictEqual(parsed.url, 'https://example.com');
      assert.strictEqual(parsed.tierDecision.resolvedTier, 'light');
    });

    it('handles warm pool entries in text format', () => {
      const diagnosis = {
        schemaVersion: 1,
        url: 'https://example.com',
        timestamp: Date.now(),
        tierDecision: {
          requestedTier: 'auto',
          resolvedTier: 'balanced',
          escalationPath: [],
          reasons: [],
          memoryPressure: false,
          canAdmitBrowser: true,
        },
        browser: {
          circuitBreaker: {
            chromium: {
              state: 'closed',
              failures: 0,
              lastFailure: 0,
              halfOpenProbeInFlight: false,
            },
            firefox: { state: 'closed', failures: 0, lastFailure: 0, halfOpenProbeInFlight: false },
            cdp: { state: 'closed', failures: 0, lastFailure: 0, halfOpenProbeInFlight: false },
          },
          warmPool: {
            entries: [
              {
                engineName: 'chromium',
                pageCount: 5,
                ageMs: 10000,
                remainingMs: 20000,
                livenessProbe: 'ok',
              },
            ],
            livenessProbe: 'ok',
            ttlMs: 30000,
            maxPages: 50,
          },
          memory: {
            canAdmit: true,
            rssMb: 100,
            hysteresis: { highWatermark: 90, lowWatermark: 85, current: 70 },
          },
        },
        strategyAdvisor: { status: 'no-data', reason: 'No domain intel available' },
        runtime: {
          nodeVersion: 'v20.0.0',
          platform: 'linux',
          arch: 'x64',
          pid: 1,
          rssMb: 100,
          uptimeSec: 10,
        },
        config: {
          maxHops: 10,
          maxBodySize: 1048576,
          sessionTtlHours: '24',
          warmPoolTtlMs: '30000',
          cookieJarEnabled: true,
          adBlockEnabled: true,
          dnsOverHttps: false,
          ssrfBypass: false,
        },
      };

      const text = formatDiagnosis(diagnosis, 'text');
      assert.ok(text.includes('chromium'));
      assert.ok(text.includes('5 pages'));
      assert.ok(text.includes('liveness: ok'));
    });

    it('handles strategy advisor with data', () => {
      const diagnosis = {
        schemaVersion: 1,
        url: 'https://example.com',
        timestamp: Date.now(),
        tierDecision: {
          requestedTier: 'auto',
          resolvedTier: 'light',
          escalationPath: [],
          reasons: [],
          memoryPressure: false,
          canAdmitBrowser: true,
        },
        browser: {
          circuitBreaker: {},
          warmPool: { entries: [] },
          memory: { canAdmit: true, rssMb: 100 },
        },
        strategyAdvisor: {
          tier: 'light',
          confidence: 0.95,
          sampleCount: 42,
          lastUpdated: Date.now(),
        },
        runtime: {
          nodeVersion: 'v20.0.0',
          platform: 'linux',
          arch: 'x64',
          pid: 1,
          rssMb: 100,
          uptimeSec: 10,
        },
        config: {
          maxHops: 10,
          maxBodySize: 1048576,
          sessionTtlHours: '24',
          warmPoolTtlMs: '30000',
          cookieJarEnabled: true,
          adBlockEnabled: true,
          dnsOverHttps: false,
          ssrfBypass: false,
        },
      };

      const text = formatDiagnosis(diagnosis, 'text');
      assert.ok(text.includes('Recommended Tier: light'));
      assert.ok(text.includes('Confidence: 95.0%'));
      assert.ok(text.includes('Samples: 42'));
    });
  });
});
