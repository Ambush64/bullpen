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

1. Check the available backends with `bullpen backends`. Phase 1 has no
   `doctor` yet; `bullpen doctor --quiet` arrives in Phase 2.
2. Write `brief.md` using `references/brief-template.md`. It must be
   self-contained and include a `verify` command.
3. Run `bullpen delegate --brief brief.md --backend opencode`.
   Use `--backend fake` only for testing the plumbing.
4. Read **only** `.bullpen/runs/<run-id>/report.json`.
5. Act on `status`:
   - `success`: skim `diffstat`, then `bullpen land <run-id>`.
   - `failed_verify`: read `verify.tail`, refine the brief once, retry. After
     two failures, do the work yourself.
   - `timeout` or `worker_error`: inspect `attempts`, `summary` and
     `verify.tail`; retry once or `bullpen discard <run-id>`.
   - `no_backend`: the CLI is missing or not authenticated; do the work
     yourself or pick another backend.
6. Open the full diff only when `status != success`, `risks` mention something
   important, or the change touches a security-sensitive path.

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

## Phase 1 limits

- One backend per run; no automatic fallback yet.
- Native transport only; ACP arrives in Phase 2.
- The ledger records worker-side tokens only; orchestrator-side measurement
  arrives in Phase 3.
- `report.json` is the contract. Do not parse the worker's raw log.
