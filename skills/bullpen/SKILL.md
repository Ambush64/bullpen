---
name: bullpen
description: Delegate bounded coding tasks to cheaper or free agent CLIs ("delegate", "offload", "save tokens", "bullpen", "have a cheaper agent do"). Use when the bullpen mode flag is ON and the task matches the delegate list below.
---

# Bullpen

A cheaper worker agent does one bounded task in an isolated git worktree. You
save tokens only if you spend few: do not read the source, the brief template,
the diff or report.json unless a step below says to.

## When

Delegate tests, mechanical refactors, migrations, boilerplate, docs,
exploration, lint cleanup, a bug with a failing test, or a second opinion, by
the size of the work:

- about 100 lines of new or changed code, or more, or many files to read:
  delegate. Three files or 300 lines saves the most.
- under about 50 lines: do it yourself; delegation costs more than it saves.
- in between: do it yourself unless the user wants it delegated.

Delegate anyway if the user asks for it.

Keep design, ambiguous specs, security-sensitive code (auth, crypto, payments)
and cross-cutting changes without tests.

## Run

One command. No `cd`, heredoc, brief file or `doctor` first:

```bash
bullpen run --class tests --files test/a.test.js,test/b.test.js --verify "npm test" --goal "Write node:test tests for src/a.js and src/b.js covering boundaries and invalid input. Do not change the source."
```

`run` delegates, then lands that run if it succeeded and reports no risks.

- `--class`: tests, refactor, migration, boilerplate, docs, explore, bugfix or review.
- `--files`: every path the worker may change.
- `--backend <id>`: only to pin a worker; leave it out to route automatically.
- `--goal`: 2-5 sentences saying the outcome, what must be covered and what must
  not change. The worker reads the code, so do not restate it. Leave out double
  quotes, backticks, `$` and secrets.
- Use `run` for tests, docs, boilerplate and explore. For other classes use
  `bullpen delegate` with the same options, check the diff, then
  `bullpen land <run-id>`.
- Runs take minutes: give the command a 10 minute timeout. For work that may
  take longer use `bullpen delegate --background` (same options), then
  `bullpen wait <run-id> --land` until it stops saying "still running".
- Add `--private` if the code must not reach a backend that trains on data.

## Result

The command output is the report.

- Landed: tell the user in a few lines. Verify already passed, so do not rerun
  tests or reread files.
- Not landed because of risks: judge them, then `bullpen land <run-id>` or
  `bullpen discard <run-id>`.
- `failed_verify`, `timeout` or `worker_error`: `bullpen discard <run-id>`,
  sharpen the goal and retry once. After two failures, do the work yourself.
- `no_backend`: discard, run `bullpen doctor`, and do the work yourself.

Read the full diff for auth, crypto, payments, migrations or dependency changes.

## Review before landing

When asked to review, or when a missed case would matter: use `delegate`, read `git diff HEAD...bullpen/<run-id>` and the source it concerns, and
look for untested conditions or wrong behaviour.

- Gaps: `bullpen revise <run-id> --feedback "<each missing case>"`, once.
- Only a few lines wrong: land, then fix them yourself.

Then `bullpen land <run-id>`.

## Never

Delegate secrets or `.env` contents. Push, add remotes or publish. Land a run
that did not succeed.

Brief files, parallel runs, token measurement, setup and limits:
`references/reference.md`.
