#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# PreToolUse hook: block git commit on main/master branch.
# Agents MUST use feature branches. User can override by asking explicitly.
# Contract: emit hookSpecificOutput.permissionDecision + exit 2 (deny) / exit 0 (ask);
# fail closed when jq/realpath are absent.
set -euo pipefail

# Fail-closed: jq and realpath are required to evaluate the tool input safely.
if ! command -v jq >/dev/null 2>&1 || ! command -v realpath >/dev/null 2>&1; then
  jq -n --arg r "jq and realpath are required for this hook" \
    '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":$r}}'
  exit 2
fi

INPUT=$(cat)

# Extract the bash command from the tool input.
COMMAND=$(printf '%s' "$INPUT" | jq -r '.tool_input.command // ""' 2>/dev/null || echo "")

# Extract the git operation (subcommand), tolerating bypass shapes:
#   git -C <path> commit, git -c key=value commit, git -X commit, git --long commit,
#   sudo git commit, GIT_DIR=... git commit, and compound commands.
git_op() {
  # Re-tokenize on whitespace (globbing off to avoid pathname expansion).
  set -f
  # shellcheck disable=SC2086
  set -- $1
  set +f
  # Skip leading environment assignments (KEY=value ...).
  while [ $# -gt 0 ]; do
    case "$1" in
      *=*) shift ;;
      *) break ;;
    esac
  done
  # Skip sudo.
  [ $# -gt 0 ] && [ "$1" = "sudo" ] && shift
  # Must start with git.
  [ $# -gt 0 ] && [ "$1" = "git" ] || return 1
  shift
  # Consume global option flags and their arguments.
  while [ $# -gt 0 ]; do
    case "$1" in
      -C|-c) [ $# -ge 2 ] && shift 2 || shift $# ;;
      --*=*) shift ;;
      --*)   shift ;;
      -[A-Za-z]?*) shift ;;
      -[A-Za-z]) [ $# -ge 2 ] && shift 2 || shift $# ;;
      *) break ;;
    esac
  done
  [ $# -gt 0 ] || return 1
  printf '%s' "$1"
}

OP=$(git_op "$COMMAND" 2>/dev/null || true)
if [ "$OP" != "commit" ]; then
  exit 0
fi

CURRENT_BRANCH=$(git symbolic-ref --short HEAD 2>/dev/null) || {
  jq -n --arg r "Cannot determine current branch. Ensure this is a git repository." \
    '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":$r}}'
  exit 2
}

if [ "$CURRENT_BRANCH" = "main" ] || [ "$CURRENT_BRANCH" = "master" ]; then
  jq -n --arg r "Cannot commit directly to $CURRENT_BRANCH. Create a feature branch first: git checkout -b feat/your-description" \
    '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":$r}}'
  exit 2
fi

# Non-default branch: allow.
exit 0
