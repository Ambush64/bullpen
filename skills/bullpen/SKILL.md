---
name: bullpen
description: Delegate bounded coding tasks to cheaper or free agent CLIs ("delegate", "offload", "save tokens", "bullpen", "have a cheaper agent do"). Use when the bullpen mode flag is ON and the task matches the delegate list below.
---

# Bullpen

Bullpen hands one bounded coding task to a cheaper worker agent running in an
isolated git worktree, then returns a small `report.json`. Read the report, not
the worker's whole session. That is where the token savings come from.

## When to delegate

- Writing or extending tests.
- Mechanical refactors with a test suite.
- Migrations and repetitive code changes.
- Boilerplate and scaffolding.
- Docs and comments.
- Repo exploration and "find all usages" summaries.
- Lint/type-error cleanup.
- Fixing a bug when a failing test already exists.
- A second-opinion review.

## Keep in the orchestrator

- Architecture and design decisions.
- Ambiguous specs.
- Security-sensitive code: auth, crypto, payments.
- Anything under about 20 lines.
- Cross-cutting changes without tests.
- Final review and landing.

## Procedure

1. Run `bullpen doctor --quiet` once per session (cached for 10 minutes). If a
   backend is missing or unhealthy, either fix it or let the router skip it.
2. Run `bullpen mark` before writing the brief, so the tokens you spend on it
   and on the review are measured. Land or discard a run before the next mark
   (including a failed run you are about to retry), or its review goes
   uncounted. Outside Claude Code it says the run will be labelled `estimate`;
   carry on.
3. Write `brief.md` using `references/brief-template.md`. It must be
   self-contained and include a `verify` command.
4. Run `bullpen delegate --brief brief.md`. The default `--backend auto` uses the
   task-class chain, applies `privacy`/`max_cost_usd`, skips cooling-down or
   unhealthy backends, and falls through on rate limits/auth/crashes (max three
   backend hops). Use `--backend <id>` only when you want to pin one backend;
   `--backend fake` is for testing the plumbing.
5. To run independent briefs concurrently, repeat `--brief` and add
   `--parallel N` (max 4). Mark once; the brief tokens are split between them.
   Each brief gets its own run id, worktree and report.
6. Read **only** `.bullpen/runs/<run-id>/report.json`.
7. Act on `status`:
   - `success`: skim `diffstat`, then `bullpen land <run-id>`.
   - `failed_verify`: read `verify.tail`, `bullpen discard <run-id>`, then
     mark, refine the brief once and retry. After two failures, do the work
     yourself.
   - `timeout` or `worker_error`: inspect `attempts`, `summary` and
     `verify.tail`, then `bullpen discard <run-id>`; retry once from the mark.
   - `no_backend`: no backend was available (missing, cooling down, or
     excluded by privacy/cost); `bullpen discard <run-id>`, run
     `bullpen doctor` and do the work yourself.
8. Open the full diff only when `status != success`, `risks` mention something
   important, or the change touches a security-sensitive path.

## Setup

- Run `bullpen init --claude`, `--codex`, or `--opencode` once per repository
  to copy the skill, slash command (Claude) and a marked `AGENTS.md` block
  (Codex/OpenCode). Add `--force` to refresh an existing copy.
- `init` never edits `.claude/settings.json` or global config. The Claude hook
  is installed as `.claude/hooks/bullpen-user-prompt-submit.sh`; wire it into
  `UserPromptSubmit` yourself if you want the reminder.
- `bullpen report [--since 7d] [--json]` summarizes ledger runs, success rate
  and estimated savings. Treat avoided/net-saved numbers as estimates. Only
  landed runs are credited, so land accepted work with `bullpen land`.

## Mode

- `bullpen mode on` / `off` writes the global flag (`~/.bullpen/mode`).
- `bullpen mode on --repo` / `off --repo` writes `<repo>/.bullpen/mode`, which
  overrides the global value for that repository.
- `bullpen mode status` shows global, repo and effective values.
- The `UserPromptSubmit` hook (`hooks/user-prompt-submit.sh`) prints a short
  reminder only when the effective mode is ON. It never edits files.

## Briefing rules

- Self-contained: no references to "the conversation above".
- File-scoped: list every path the worker may touch in `files`.
- Always include a runnable `verify` command.
- State the constraints: no new dependencies, no pushes, no remote changes.
- Never include secrets, API keys, tokens or `.env` contents. Bullpen's linter
  rejects obvious secrets.
- Ask for a short `## Summary` and a `## Risks` list so the report stays small.

## Review rules

- Trust the verify result, but skim the diffstat.
- Open the full diff for auth, crypto, payments, migrations and dependency
  changes.
- Treat a green verify as necessary, not sufficient: the tests may be weak.
- Land only a `success` run. Never land a `failed_verify` or `timeout` run.

## Never

- Delegate secrets or `.env` contents.
- Push, add remotes or publish.
- Edit the user's working tree directly; workers edit only their worktree.
- Land without verify passing (the CLI enforces this).
- Let a worker run without a timeout.

## Current limits

- The router uses static chains and cooldown state; there is no learned routing
  or measured success-rate scoring yet.
- ACP works through `acpx` and `acp:<agent>`; per-agent auth is still the user's
  responsibility.
- `local` needs a running Ollama; `openrouter-free` needs OpenRouter auth. Both
  are unverified in this build.
- Brief and review tokens are measured only from Claude Code sessions after
  `bullpen mark`. All session usage from `mark` to `delegate`, and from the end
  of `delegate` to `land`/`discard`, is counted, including unrelated work.
  Subagent usage is not. If the session is not detected, pass
  `--session <jsonl>` to `mark`, `delegate`, `land` and `discard`.
- `report.json` is the contract. Do not parse the worker's raw log.
