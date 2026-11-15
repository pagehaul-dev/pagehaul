#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# PreToolUse hook: block git push to main/master, require approval for all pushes.
# Contract: emit hookSpecificOutput.permissionDecision + exit 2 (deny) / exit 0 (ask);
# fail closed when jq/realpath are absent.
set -euo pipefail

if ! command -v jq >/dev/null 2>&1 || ! command -v realpath >/dev/null 2>&1; then
  jq -n --arg r "jq and realpath are required for this hook" \
    '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":$r}}'
  exit 2
fi

INPUT=$(cat)

COMMAND=$(printf '%s' "$INPUT" | jq -r '.tool_input.command // ""' 2>/dev/null || echo "")

git_op() {
  set -f
  # shellcheck disable=SC2086
  set -- $1
  set +f
  while [ $# -gt 0 ]; do
    case "$1" in
      *=*) shift ;;
      *) break ;;
    esac
  done
  [ $# -gt 0 ] && [ "$1" = "sudo" ] && shift
  [ $# -gt 0 ] && [ "$1" = "git" ] || return 1
  shift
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
if [ "$OP" != "push" ]; then
  exit 0
fi

CURRENT_BRANCH=$(git symbolic-ref --short HEAD 2>/dev/null) || {
  jq -n --arg r "Cannot determine current branch. Ensure this is a git repository." \
    '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":$r}}'
  exit 2
}

if [ "$CURRENT_BRANCH" = "main" ] || [ "$CURRENT_BRANCH" = "master" ]; then
  jq -n --arg r "Cannot push from $CURRENT_BRANCH branch. Push from a feature branch instead." \
    '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":$r}}'
  exit 2
fi

# Parse refspec from push args: deny any push targeting main/master refs.
# Isolate the push segment: drop everything before "git push", then trailing compounds.
PUSH_ARGS=$(printf '%s' "$COMMAND" | sed -E 's/.*\bgit\s+(-[^ ]+ )*push\b[[:space:]]*//')
PUSH_ARGS=$(printf '%s' "$PUSH_ARGS" | sed 's/[;&|].*//')

if printf '%s' "$PUSH_ARGS" | grep -qE '(^| )((main|master)(:[A-Za-z0-9_.-]+)?|HEAD:(main|master)|refs/heads/(main|master))( |$)'; then
  jq -n --arg r "Cannot push to main/master from any branch. Push a feature branch instead." \
    '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":$r}}'
  exit 2
fi

# Feature branch push — require user approval.
jq -n --arg r "Push requires your approval. Confirm you want to push this branch to remote." \
  '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":$r}}'
exit 0
