#!/usr/bin/env node
// SPDX-License-Identifier: MIT

import { logError } from './lib/cli-utils.mjs';
import './scrape.mjs';

process.on('unhandledRejection', (err) => {
  logError('[fatal] unhandled rejection:', err);
  process.exitCode = 1;
});
process.on('uncaughtException', (err) => {
  logError('[fatal] uncaught exception:', err);
  process.exitCode = 1;
});
process.on('SIGTERM', () => {
  logError('[pagehaul] SIGTERM');
  process.exit(1);
});
process.on('SIGINT', () => {
  logError('[pagehaul] SIGINT');
  process.exit(1);
});
process.on('SIGHUP', () => {
  logError('[pagehaul] SIGHUP');
  process.exit(1);
});
