// SPDX-License-Identifier: MIT
/**
 * Diagnose Command - Dry-run tier walk simulation for `pagehaul diagnose --why <url>`
 *
 * Imports TierDecisionEngine (Task 7) and browser.mjs getDiagnosisSnapshot()
 * to provide visibility into tier selection, memory state, and browser health.
 */

import {
  autoEscalate,
  resolveTier,
  assessFinalOutput,
  getRetryCount,
  TIER_FETCH,
} from './tier-decision.mjs';
import { getDiagnosisSnapshot } from './browser.mjs';
import { TIER_ORDER, MAX_HOPS, MAX_BODY_SIZE } from './constants.mjs';

/**
 * Run dry-run tier simulation without making network calls.
 * Returns a detailed diagnosis object for CLI output.
 */
export async function diagnoseUrl(url, opts = {}) {
  const { tier: forcedTier, proxy, timeout, format = 'text' } = opts;

  // Build scrape options
  const scrapeOpts = {
    url,
    tier: forcedTier || 'auto',
    proxy,
    timeout,
    format,
  };

  // Get browser diagnosis snapshot
  const browserSnapshot = await getDiagnosisSnapshot();

  // Simulate tier decision using the same logic as autoEscalate
  const maxTierIdx = forcedTier ? TIER_ORDER.indexOf(forcedTier) : 3;
  const tiers = TIER_ORDER.slice(0, maxTierIdx + 1);
  const tierHint = {}; // No tier hint for dry-run
  const resolvedMaxTierIdx = resolveTier(url, tierHint);

  // Get starting tier from strategy advisor
  let startIdx = 0;
  let fetchOpts = { ...scrapeOpts };
  try {
    const { getStrategy } = await import('./strategy-advisor.mjs');
    const advisorResult = getStrategy(url, {
      maxTierIdx: resolvedMaxTierIdx,
      canAdmitBrowser: () => browserSnapshot.memory.canAdmit,
    });
    startIdx = Math.max(0, advisorResult.startTierIdx);
    if (advisorResult.profile) {
      fetchOpts = { ...fetchOpts, tlsProfile: advisorResult.profile };
    }
  } catch {
    // Strategy advisor not available
  }

  // Build escalation path and reasons
  const escalationPath = tiers.slice(startIdx);
  const reasons = [];
  if (startIdx > 0) {
    reasons.push(`Strategy advisor recommends starting at ${tiers[startIdx]}`);
  }
  if (!browserSnapshot.memory.canAdmit) {
    reasons.push('Memory pressure — browser tiers may be skipped');
  }

  const tierDecision = {
    requestedTier: scrapeOpts.tier,
    resolvedTier: escalationPath[0] || 'ultralight',
    escalationPath,
    reasons,
    memoryPressure: !browserSnapshot.memory.canAdmit,
    canAdmitBrowser: browserSnapshot.memory.canAdmit,
  };

  // Get strategy advisor recommendation if available
  let strategyAdvice = null;
  try {
    const { getStrategy, getDomainIntel } = await import('./strategy-advisor.mjs');
    const { extractDomain } = await import('./url-utils.mjs');
    const domain = extractDomain(url);
    if (domain) {
      const advisorResult = getStrategy(url);
      const state = getDomainIntel(domain);
      strategyAdvice = {
        tier:
          advisorResult.startTierIdx >= 0 ? TIER_ORDER[advisorResult.startTierIdx] : 'ultralight',
        startTierIdx: advisorResult.startTierIdx,
        delayMs: advisorResult.delayMs,
        profile: advisorResult.profile,
        reasoning: advisorResult.reasoning,
        state: state
          ? {
              workingTier: state.workingTier,
              backoffExponent: state.backoffExponent,
              profileWins: state.profileWins ? Object.fromEntries(state.profileWins) : {},
            }
          : null,
      };
    }
  } catch {
    // Strategy advisor not available or no data
  }

  // Build diagnosis result
  const diagnosis = {
    schemaVersion: 1,
    url: url, // Will be redacted by caller if needed
    timestamp: Date.now(),
    tierDecision: {
      requestedTier: scrapeOpts.tier,
      resolvedTier: tierDecision.resolvedTier,
      escalationPath: tierDecision.escalationPath,
      reasons: tierDecision.reasons,
      memoryPressure: tierDecision.memoryPressure,
      canAdmitBrowser: tierDecision.canAdmitBrowser,
    },
    browser: browserSnapshot,
    strategyAdvisor: strategyAdvice
      ? {
          tier: strategyAdvice.tier,
          startTierIdx: strategyAdvice.startTierIdx,
          delayMs: strategyAdvice.delayMs,
          profile: strategyAdvice.profile,
          reasoning: strategyAdvice.reasoning,
          state: strategyAdvice.state,
        }
      : { status: 'no-data', reason: 'No domain intel available' },
    runtime: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      pid: process.pid,
      rssMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      uptimeSec: Math.floor(process.uptime()),
    },
    config: {
      maxHops: MAX_HOPS,
      maxBodySize: MAX_BODY_SIZE,
      sessionTtlHours: process.env.PAGEHAUL_SESSION_TTL_HOURS || '24',
      warmPoolTtlMs: process.env.PAGEHAUL_WARM_POOL_TTL_MS || '30000',
      cookieJarEnabled: process.env.PAGEHAUL_COOKIE_JAR_ENABLE !== '0',
      adBlockEnabled: process.env.PAGEHAUL_AD_BLOCK_DISABLE !== '1',
      dnsOverHttps: process.env.PAGEHAUL_DNS_OVER_HTTPS === '1',
      ssrfBypass: process.env.PAGEHAUL_SSRF_BYPASS === '1',
    },
  };

  return diagnosis;
}

/**
 * Format diagnosis for CLI output (text or JSON)
 */
export function formatDiagnosis(diagnosis, format = 'text') {
  if (format === 'json') {
    return JSON.stringify(diagnosis, null, 2);
  }

  // Text format - human readable
  const lines = [];
  lines.push('═══════════════════════════════════════');
  lines.push('  pagehaul diagnose');
  lines.push('═══════════════════════════════════════');
  lines.push('');

  // URL
  lines.push(`URL: ${diagnosis.url}`);
  lines.push('');

  // Tier Decision
  lines.push('── Tier Decision ──');
  const td = diagnosis.tierDecision;
  lines.push(`  Requested:  ${td.requestedTier}`);
  lines.push(`  Resolved:   ${td.resolvedTier}`);
  lines.push(`  Escalation: ${td.escalationPath.join(' → ') || '(none)'}`);
  if (td.reasons.length > 0) {
    lines.push('  Reasons:');
    for (const reason of td.reasons) {
      lines.push(`    - ${reason}`);
    }
  }
  lines.push(`  Memory Pressure: ${td.memoryPressure ? 'YES' : 'NO'}`);
  lines.push(`  Can Admit Browser: ${td.canAdmitBrowser ? 'YES' : 'NO'}`);
  lines.push('');

  // Browser Health
  lines.push('── Browser Health ──');
  const cb = diagnosis.browser.circuitBreaker;
  lines.push('  Circuit Breakers:');
  for (const [engine, state] of Object.entries(cb)) {
    lines.push(
      `    ${engine}: ${state.state.toUpperCase()} (failures: ${state.failures}, half-open: ${state.halfOpenProbeInFlight ? 'yes' : 'no'})`,
    );
  }
  lines.push('');
  lines.push('  Warm Pool:');
  const wp = diagnosis.browser.warmPool;
  lines.push(`    Entries: ${wp.entries.length}`);
  lines.push(`    TTL: ${wp.ttlMs}ms, Max Pages: ${wp.maxPages}`);
  if (wp.entries.length > 0) {
    for (const entry of wp.entries) {
      lines.push(
        `    - ${entry.engineName}: ${entry.pageCount} pages, ${entry.ageMs}ms old, ${entry.remainingMs}ms remaining, liveness: ${entry.livenessProbe}`,
      );
    }
  } else {
    lines.push('    (empty)');
  }
  lines.push('');
  lines.push('  Memory:');
  const mem = diagnosis.browser.memory;
  lines.push(`    Can Admit: ${mem.canAdmit ? 'YES' : 'NO'}`);
  lines.push(`    RSS: ${mem.rssMb} MB`);
  if (mem.hysteresis) {
    lines.push(`    High Watermark: ${mem.hysteresis.highWatermark}%`);
    lines.push(`    Low Watermark: ${mem.hysteresis.lowWatermark}%`);
    lines.push(`    Current: ${mem.hysteresis.current}%`);
  }
  lines.push('');

  // Strategy Advisor
  lines.push('── Strategy Advisor ──');
  const sa = diagnosis.strategyAdvisor;
  if (sa.status === 'no-data') {
    lines.push(`  ${sa.reason}`);
  } else {
    lines.push(`  Recommended Tier: ${sa.tier}`);
    lines.push(`  Confidence: ${(sa.confidence * 100).toFixed(1)}%`);
    lines.push(`  Samples: ${sa.sampleCount}`);
    lines.push(`  Last Updated: ${new Date(sa.lastUpdated).toISOString()}`);
  }
  lines.push('');

  // Runtime
  lines.push('── Runtime ──');
  const rt = diagnosis.runtime;
  lines.push(`  Node: ${rt.nodeVersion} (${rt.platform}/${rt.arch})`);
  lines.push(`  PID: ${rt.pid}, RSS: ${rt.rssMb} MB, Uptime: ${rt.uptimeSec}s`);
  lines.push('');

  // Config
  lines.push('── Config ──');
  const cfg = diagnosis.config;
  lines.push(`  Max Hops: ${cfg.maxHops}`);
  lines.push(`  Max Body Size: ${cfg.maxBodySize} bytes`);
  lines.push(`  Session TTL: ${cfg.sessionTtlHours}h`);
  lines.push(`  Warm Pool TTL: ${cfg.warmPoolTtlMs}ms`);
  lines.push(`  Cookie Jar: ${cfg.cookieJarEnabled ? 'ON' : 'OFF'}`);
  lines.push(`  Ad Block: ${cfg.adBlockEnabled ? 'ON' : 'OFF'}`);
  lines.push(`  DoH: ${cfg.dnsOverHttps ? 'ON' : 'OFF'}`);
  lines.push(`  SSRF Bypass: ${cfg.ssrfBypass ? 'ON (dev only)' : 'OFF'}`);

  return lines.join('\n');
}
