# Bullpen reference

Read this only when `SKILL.md` is not enough.

## Brief files

For a task that needs more than a short goal (constraints, a longer timeout, a
cost limit), write `brief.md` from `brief-template.md` and run
`bullpen delegate --brief brief.md`. It must be self-contained, list `files` and
include a runnable `verify` command. Never include secrets, API keys, tokens or
`.env` contents; the linter rejects obvious ones.

## Landing

`land` refuses during a merge, rebase, cherry-pick or revert, when the run
changed nothing, and when another branch is checked out than the one the run
started from (`--onto-current` overrides that last one). If the branch has moved
since the run started, verify runs again on the merged result first. `land
latest` refuses while more than one successful run is waiting. `--if-clean` also
refuses a run whose worker gave no risk list.

## Long runs

`delegate --background` takes one task, prints its run id and returns. `bullpen
wait <run-id>` blocks for up to 540 seconds (`--timeout`), exits 2 if the run is
still going, and with `--land` lands a clean result. `bullpen status` lists
running ones. A running run cannot be discarded, and there is no cancel command:
its `timeout_sec` ends it.

## Parallel runs

Repeat `--brief` and add `--parallel N` (max 4) for independent briefs. Each
gets its own run id, worktree and report. Land them one at a time by run id, not
with `land latest`.

## Revise

`bullpen revise <run-id> --feedback "..."` sends your review back to the worker
that did a pending run. Verify runs again; if the revision fails, the earlier
version is kept. A `failed_verify` run can be revised too.

## Review pass

With `--review`, a `tests` run that passes its verify command gets a second pass
from the same worker: go through the code condition by condition and add the tests that are
missing. If that pass fails, times out or breaks verify, the first version is
kept and the output says so. It is off by default: it costs much more time and
worker quota and has not been shown to improve quality.

## Is it worth delegating?

`bullpen suggest "<task>"` or `bullpen suggest --file task.md` gives a local,
rough verdict for a person deciding. The skill does not call it.

## Routing

The default `--backend auto` uses a chain per task class, applies `privacy` and
`max_cost_usd`, skips cooling-down or unhealthy backends and falls through on
rate limits, auth errors and crashes (at most three hops). `--backend <id>` pins
one; `--backend fake` tests the plumbing.

## Measuring tokens

`bullpen mark` before writing the goal or brief measures the tokens you spend on
it and on the review, at the price of one more turn. Without it a run is
labelled `estimate`. Land or discard before the next mark. All session usage
from `mark` to `delegate`, and from the end of `delegate` to `land`/`discard`,
is counted, including unrelated work. Subagent usage is not. Only Claude Code
sessions are measured; if the session is not detected, pass `--session <jsonl>`
to `mark`, `delegate`, `land` and `discard`.

`bullpen report [--since 7d] [--json]` summarizes runs, success rate and
estimated savings. Avoided and net-saved numbers are estimates, and only landed
runs are credited.

## Setup

- `bullpen init --claude`, `--codex` or `--opencode`, once per repository,
  copies the skill, slash command (Claude) and a marked `AGENTS.md` block
  (Codex/OpenCode). `--force` refreshes a copy.
- `init` never edits `.claude/settings.json` or global config. Wire
  `.claude/hooks/bullpen-user-prompt-submit.sh` into `UserPromptSubmit`
  yourself if you want the reminder.

## Mode

- `bullpen mode on` / `off` writes the global flag (`~/.bullpen/mode`).
- `--repo` writes `<repo>/.bullpen/mode`, which overrides it.
- `bullpen mode status` shows the effective value.

## Limits

- The router uses static chains and cooldowns; nothing is learned.
- ACP works through `acpx` and `acp:<agent>`; agent sign-in is yours to set up.
- `local` needs a running Ollama and `openrouter-free` needs OpenRouter auth.
  Both are unverified.
- `report.json` is the contract. Do not parse the worker's raw log.
