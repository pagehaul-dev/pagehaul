// SPDX-License-Identifier: MIT
// ─── Browser Tier Configuration ────────────────────────────────────────────────
// Tier configs (balanced/heavy) and unified launchBrowser entry point

import {
  CHROMIUM_BALANCED_EXTRA,
  CHROMIUM_COMMON_FLAGS,
  BALANCED_BLOCK_PATTERNS,
  HEAVY_BLOCK_PATTERNS,
  WEBRTC_FLAGS,
} from './browser-launch.mjs';
import { _getEffectiveBaseFlags } from './browser-launch.mjs';
import { launchScrape } from './browser-runner.mjs';

export const BROWSER_TIER_CONFIG = {
  balanced: {
    waitUntil: 'domcontentloaded',
    timeout: 25000,
    blockPatterns: BALANCED_BLOCK_PATTERNS,
    flags: [..._getEffectiveBaseFlags(), ...CHROMIUM_COMMON_FLAGS, ...CHROMIUM_BALANCED_EXTRA],
    behavioralFingerprint: true,
  },
  heavy: {
    waitUntil: 'networkidle',
    timeout: 45000,
    blockPatterns: HEAVY_BLOCK_PATTERNS,
    flags: [..._getEffectiveBaseFlags(), ...CHROMIUM_COMMON_FLAGS],
    behavioralFingerprint: true,
  },
};

/** Unified browser tier entry — parameterized by tier name. */
export async function launchBrowser(url, { tier, blockWebrtc = true, ...options } = {}) {
  const config = BROWSER_TIER_CONFIG[tier];
  if (!config) {
    throw new Error(`Unknown browser tier: ${tier}`);
  }
  let launchFlags = [...config.flags];
  if (blockWebrtc) launchFlags = [...launchFlags, ...WEBRTC_FLAGS];
  return launchScrape(url, { ...config, tier, blockWebrtc, flags: launchFlags, ...options });
}
