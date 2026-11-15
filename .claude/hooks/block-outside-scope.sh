#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# PreToolUse hook: block file writes/edits outside project scope.
# Contract: emit hookSpecificOutput.permissionDecision + exit 2 (deny) / exit 0 (ask);
# fail closed when jq/realpath are absent.
set -euo pipefail

if ! command -v jq >/dev/null 2>&1 || ! command -v realpath >/dev/null 2>&1; then
  jq -n --arg r "jq and realpath are required for this hook" \
    '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":$r}}'
  exit 2
fi

INPUT=$(cat)

FILE_PATH=$(printf '%s' "$INPUT" | jq -r '.tool_input.file_path // .tool_input.filePath // ""' 2>/dev/null || echo "")

if [ -z "$FILE_PATH" ]; then
  exit 0
fi

# Get project root (fail closed if it cannot be determined).
PROJECT_ROOT=$(git rev-parse --show-toplevel 2>/dev/null) || {
  jq -n --arg r "Cannot determine project root. Ensure this is a git repository." \
    '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":$r}}'
  exit 2
}

# Canonical absolute path; -m tolerates not-yet-existing files (Write tool target).
ABS=$(realpath -m -- "$FILE_PATH" 2>/dev/null || printf '%s' "$FILE_PATH")

# Boundary-checked containment: exact root match OR root/...
# Sibling dirs (pagehaul-evil) and ../traversal both fail this check.
if [[ "$ABS" != "$PROJECT_ROOT" && "$ABS" != "$PROJECT_ROOT"/* ]]; then
  jq -n --arg r "File path outside project scope. Stay within the project directory." \
    '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":$r}}'
  exit 2
fi

exit 0
