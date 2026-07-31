#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# PreToolUse hook: block file writes/edits outside project scope.
set -euo pipefail

INPUT=$(cat)

# Extract file path from tool input
FILE_PATH=$(echo "$INPUT" | jq -r '.tool_input.file_path // .tool_input.filePath // ""' 2>/dev/null || echo "")

if [ -z "$FILE_PATH" ]; then
  exit 0
fi

# Get project root
PROJECT_ROOT=$(git rev-parse --show-toplevel 2>/dev/null || {
  echo '{"decision":"deny","reason":"Cannot determine project root. Ensure this is a git repository."}'
  exit 0
})

# Canonical absolute path; -m tolerates not-yet-existing files (Write tool target)
ABS=$(realpath -m -- "$FILE_PATH" 2>/dev/null || echo "$FILE_PATH")

# Boundary-checked containment: exact root match OR root/...
# Sibling dirs (pagehaul-evil) and ../traversal both fail this check
if [[ "$ABS" != "$PROJECT_ROOT" && "$ABS" != "$PROJECT_ROOT"/* ]]; then
  jq -n --arg r "File path outside project scope. Stay within the project directory." '{"decision":"deny","reason":$r}'
  exit 0
fi

exit 0
