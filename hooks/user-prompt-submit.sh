#!/usr/bin/env sh
# Bullpen UserPromptSubmit hook for Claude Code.
# Prints a short reminder only when Bullpen mode is ON. It never edits files.
#
# Wire it up in the project or user settings:
#   "hooks": {
#     "UserPromptSubmit": [
#       { "hooks": [ { "type": "command",
#                      "command": "/absolute/path/to/hooks/user-prompt-submit.sh" } ] }
#     ]
#   }
#
# Repo mode (.bullpen/mode) overrides global mode (~/.bullpen/mode).
set -u

project="${CLAUDE_PROJECT_DIR:-$PWD}"
mode=""

# A valid repo mode wins; an unreadable/invalid file falls back to global.
if [ -f "$project/.bullpen/mode" ]; then
  repo_mode=$(tr -d '[:space:]' < "$project/.bullpen/mode" 2>/dev/null) || repo_mode=""
  if [ "$repo_mode" = "on" ] || [ "$repo_mode" = "off" ]; then
    mode="$repo_mode"
  fi
fi

if [ -z "$mode" ] && [ -f "${HOME}/.bullpen/mode" ]; then
  mode=$(tr -d '[:space:]' < "${HOME}/.bullpen/mode" 2>/dev/null) || mode=""
fi

if [ "$mode" = "on" ]; then
  printf '%s\n' "Bullpen mode is ON: delegate bounded tasks to a worker with the bullpen skill; keep design, security and final review in the orchestrator."
fi
