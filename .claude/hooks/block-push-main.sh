#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# PreToolUse hook: block git push to main/master, require approval for all pushes.
set -euo pipefail

INPUT=$(cat)

# Extract the bash command
COMMAND=$(echo "$INPUT" | jq -r '.tool_input.command // ""' 2>/dev/null || echo "")

# Intercept git push commands (handles -C, env-prefix, compound commands)
if ! echo "$COMMAND" | grep -qE '(^|[;&|])\s*git\s+(-[^\s]+\s+)*push\b'; then
  exit 0
fi

# Check if pushing to main/master (explicit or implicit)
CURRENT_BRANCH=$(git symbolic-ref --short HEAD 2>/dev/null || echo "detached")

if [ "$CURRENT_BRANCH" = "main" ] || [ "$CURRENT_BRANCH" = "master" ]; then
  echo '{"decision":"deny","reason":"Cannot push from main branch. Push from a feature branch instead."}'
  exit 0
fi

# Parse refspec from push args — deny any push targeting main/master refs
# Isolate the push segment: drop everything before "git push", then trailing compounds
PUSH_ARGS=$(echo "$COMMAND" | sed -E 's/.*\bgit\s+(-[^ ]+ )*push\b[[:space:]]*//')
PUSH_ARGS=$(echo "$PUSH_ARGS" | sed 's/[;&|].*//')

if printf '%s' "$PUSH_ARGS" | grep -qE '(^| )((main|master)(:[A-Za-z0-9_.-]+)?|HEAD:(main|master)|refs/heads/(main|master))( |$)'; then
  echo '{"decision":"deny","reason":"Cannot push to main/master from any branch. Push a feature branch instead."}'
  exit 0
fi

# Feature branch push — require user approval
echo '{"decision":"ask","reason":"Push requires your approval. Confirm you want to push this branch to remote."}'
exit 0
