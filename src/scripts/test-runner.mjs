#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Version-conditional test runner: adds --experimental-test-module-mocks on Node >= 24.17
import { execFileSync } from 'node:child_process';

const [major, minor] = process.versions.node.split('.').map(Number);
const hasMockModuleFlag = major > 24 || (major === 24 && minor >= 17);

const args = process.argv.slice(2);
const nodeArgs = ['--experimental-test-coverage', '--test', '--test-force-exit'];
if (hasMockModuleFlag) {
  nodeArgs.splice(0, 0, '--experimental-test-module-mocks');
}

try {
  execFileSync('node', [...nodeArgs, ...args], { stdio: 'inherit' });
} catch (e) {
  process.exit(e.status ?? 1);
}
