// SPDX-License-Identifier: MIT
import { mock } from 'node:test';

// Guard for mock.module() — only available with --experimental-test-module-mocks (Node 24.17+).
// On Node 20-24.16, mock.module is undefined → tests that depend on it are skipped.
export const hasMockModule = typeof mock.module === 'function';
