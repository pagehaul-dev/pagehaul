#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Coverage threshold enforcement — parses Node.js test coverage output.
// ponytail: runs after `npm test`, fails if below threshold.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Thresholds (percentages)
const THRESHOLDS = {
  overallLine: 55, // overall line coverage minimum
  libLine: 75, // src/lib/ line coverage minimum
};

// Parse coverage output from stdin or a file
const coverageFile = process.argv[2];
let input;

if (coverageFile) {
  input = readFileSync(coverageFile, 'utf8');
} else {
  // Read from the coverage output file that `npm test` writes
  const coveragePath = join(__dirname, '..', '..', 'coverage', 'coverage.txt');
  try {
    input = readFileSync(coveragePath, 'utf8');
  } catch {
    console.log('[check-coverage] No coverage file found — skipping threshold check');
    process.exit(0);
  }
}

// Parse coverage lines: "ℹ all files | 58.39 | 82.54 | 62.32 |"
const lines = input.split('\n');
let overallLine = null;
const libLines = [];

for (const line of lines) {
  if (line.includes('all files')) {
    const match = line.match(/\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|/);
    if (match) {
      overallLine = parseFloat(match[1]);
    }
  }
  // Collect individual file coverage for src/lib/ modules
  if (line.includes('src/lib/') || line.includes('lib/')) {
    const match = line.match(/\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|/);
    if (match) {
      libLines.push(parseFloat(match[1]));
    }
  }
}

let failed = false;

// Check overall line coverage
if (overallLine !== null) {
  if (overallLine < THRESHOLDS.overallLine) {
    console.error(
      `[check-coverage] FAIL: Overall line coverage ${overallLine}% < ${THRESHOLDS.overallLine}% threshold`,
    );
    failed = true;
  } else {
    console.log(
      `[check-coverage] OK: Overall line coverage ${overallLine}% >= ${THRESHOLDS.overallLine}%`,
    );
  }
}

// Check src/lib/ line coverage
if (libLines.length > 0) {
  const libAvg = libLines.reduce((a, b) => a + b, 0) / libLines.length;
  if (libAvg < THRESHOLDS.libLine) {
    console.error(
      `[check-coverage] FAIL: src/lib/ line coverage ${Math.round(libAvg * 10) / 10}% < ${THRESHOLDS.libLine}% threshold`,
    );
    failed = true;
  } else {
    console.log(
      `[check-coverage] OK: src/lib/ line coverage ${Math.round(libAvg * 10) / 10}% >= ${THRESHOLDS.libLine}%`,
    );
  }
}

if (failed) {
  process.exit(1);
}
