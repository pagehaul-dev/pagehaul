#!/usr/bin/env node
/**
 * Vault-to-root doc sync.
 *
 * Reads .vault/AGENTS.md and .vault/CLAUDE.md (source of truth),
 * strips VAULT-ONLY blocks and AUTO-MANAGED markers, writes clean
 * OSS copies to the repo root.
 *
 * Usage:
 *   node scripts/sync-docs.mjs          # write root copies
 *   node scripts/sync-docs.mjs --check  # dry-run: exits 1 if root would change
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')

const FILES = ['AGENTS.md', 'CLAUDE.md']
const check = process.argv.includes('--check')

/**
 * Strip vault-only content and auto-managed markers from vault source.
 * Produces a clean community-facing copy.
 */
function stripVaultContent(src) {
  const lines = src.split('\n')
  const out = []
  const vaultStack = [] // stack of nesting depth for nested VAULT-ONLY blocks

  for (const raw of lines) {
    let line = raw
    // --- VAULT-ONLY block handling (stack-based for nesting) ---
    // Only skip lines where VAULT-ONLY is the primary subject (starts with it)
    // Lines with inline VAULT-ONLY markers need special processing below
    if (/^\s*<!--\s*VAULT-ONLY:/.test(line)) {
      if (/<!--\s*\/VAULT-ONLY/.test(line)) {
        // Entire block opens and closes on one line — skip it
        continue
      }
      // Opening tag — push onto stack, skip this line
      vaultStack.push(true)
      continue
    }
    if (vaultStack.length > 0) {
      if (line.includes('<!-- /VAULT-ONLY')) {
        // Closing tag — pop from stack, skip this line
        vaultStack.pop()
        continue
      }
      // Inside vault-only block — skip content lines
      continue
    }
    // Inline VAULT-ONLY markers within a line — strip the marker pairs, keep content
    if (line.includes('<!-- VAULT-ONLY:') || line.includes('<!-- /VAULT-ONLY')) {
      line = line.replace(/<!--\s*VAULT-ONLY[^>]*-->\s*/g, '').replace(/<!--\s*\/VAULT-ONLY[^>]*-->\s*/g, '')
      // After stripping inline markers, clean up leftover artifacts
      line = line.replace(/,\s*,/g, ',').replace(/\s+,/g, ',').replace(/\(\s*\)/g, '')
    }

    // --- AUTO-MANAGED marker stripping (keep content) ---
    // Remove opening, closing, and END markers but keep the lines between
    if (/<!--\s*\/?(?:END\s+)?AUTO-MANAGED(?::\s*\S+)?\s*-->/.test(line)) {
      continue
    }

    // --- Lines where .vault/ is the primary subject ---
    // Table rows: | `.vault/...` | description |
    if (/^\s*\|\s*`\.vault\//.test(line)) continue
    // List items starting with .vault/ reference
    if (/^\s*[-*]\s+`\.vault\//.test(line)) continue
    // Numbered steps referencing .vault/ (but not .gitignore mentions)
    if (/^\s*\d+\.\s+.*`\.vault\//.test(line) && !/Excludes|ignores|gitignore/i.test(line)) continue

    out.push(line)
  }

  let result = out.join('\n').replace(/\n{3,}/g, '\n\n')

  // Clean orphaned punctuation left by VAULT-ONLY stripping
  result = result.replace(/,\s*,/g, ',')
  result = result.replace(/\s+,/g, ',')
  result = result.replace(/\(\s*\)/g, '')
  result = result.replace(/\[[ \t]+\]/g, '[]')

  return result
}

let dirty = false

for (const file of FILES) {
  const src = readFileSync(join(ROOT, '.vault', file), 'utf8')
  const clean = stripVaultContent(src)
  const dest = join(ROOT, file)

  if (check) {
    const existing = readFileSync(dest, 'utf8')
    if (clean !== existing) {
      console.error(`[sync-docs] ${file} would change — run without --check to apply`)
      dirty = true
    } else {
      console.log(`[sync-docs] ${file} is up to date`)
    }
  } else {
    writeFileSync(dest, clean)
    console.log(`[sync-docs] wrote ${file} (${clean.split('\n').length} lines)`)
  }
}

if (check && dirty) process.exit(1)
