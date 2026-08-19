#!/usr/bin/env node
// SPDX-License-Identifier: MIT
import './scrape.mjs';

// why: unhandled errors at process level — set exitCode, let scrape.mjs handle signal cleanup
process.on('unhandledRejection', (err) => {
  console.error('[fatal] unhandled rejection:', err);
  process.exitCode = 1;
});
process.on('uncaughtException', (err) => {
  console.error('[fatal] uncaught exception:', err);
  process.exitCode = 1;
});
