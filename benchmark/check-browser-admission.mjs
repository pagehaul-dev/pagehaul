#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * benchmark/check-browser-admission.mjs
 *
 * Exits 0 if canAdmitBrowser() returns true, 1 otherwise.
 * Used by run-audit.sh as a pre-check before the heavy tier.
 */
import { canAdmitBrowser } from "../src/lib/browser-admission.mjs";
process.exit(canAdmitBrowser() ? 0 : 1);
