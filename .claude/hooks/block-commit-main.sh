#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# PreToolUse hook: block git commit on main/master branch.
# Agents MUST use feature branches. User can override by asking explicitly.
set -euo pipefail

INPUT=$(cat)

# Extract the bash command from the tool input
COMMAND=$(echo "$INPUT" | jq -r '.tool_input.command // ""' 2>/dev/null || echo "")

# Intercept git commit commands (handles -C, env-prefix, compound commands)
if ! echo "$COMMAND" | grep -qE '(^|[;&|])\s*git\s+(-[^\s]+\s+)*commit\b'; then
  exit 0
fi

# Check current branch
CURRENT_BRANCH=$(git symbolic-ref --short HEAD 2>/dev/null || echo "detached")

if [ "$CURRENT_BRANCH" = "main" ] || [ "$CURRENT_BRANCH" = "master" ]; then
  echo '{"decision":"deny","reason":"Cannot commit directly to main. Create a feature branch first: git checkout -b feat/your-description"}'
  exit 0
fi

# Non-default branch: allow
exit 0
