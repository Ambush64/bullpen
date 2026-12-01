# Bullpen evals

Runs 12 tasks twice, by Claude alone and by Claude delegating through Bullpen,
and writes a table of measured orchestrator tokens, pass rate and wall time.

Design: `docs/superpowers/specs/2026-11-30-phase4-evals-design.md`.

## Status

A few small real runs have been made on Windows (see `ROADMAP.md`). They are too
few to say whether Bullpen saves tokens in general.

## Try it without spending quota

```bash
npm run eval -- --claude test/helpers/standin-claude.mjs --tasks tests-shipping --worker fake
```

The table is labelled `STAND-IN RUN: not a measurement`.

## Real runs

Real runs start Claude sessions and spend your plan quota or API credit: two per
task per repeat, so 24 for the full set once. Delegation also uses the chosen
worker backend. Start with one pair:

```bash
npm run eval -- --real --model <name> --worker <backend> --tasks tests-shipping
```

| Option | Meaning |
| --- | --- |
| `--real` | allow a real executable; requires `--model` |
| `--claude <path>` | executable; default is `CLAUDE_CODE_EXECPATH` (set inside the desktop app), else `claude` on `PATH` |
| `--model <name>` | model used by both arms |
| `--effort <level>` | effort for both arms (default `medium`) |
| `--worker <backend>` | Bullpen backend for delegation (default `auto`) |
| `--flow <name>` | `direct` (default), or `review`: Claude checks the work before landing |
| `--tasks <id,id>` | subset of `evals/tasks/` |
| `--repeat <n>` | repeats per task; the table shows medians |
| `--out <dir>` / `--resume <dir>` | new results directory, or continue an interrupted one |
| `--reuse-alone <dir>` | take Claude-alone runs from earlier results instead of running them (repeatable) |
| `--max-budget-usd <n>` | passed to Claude |
| `--keep` | keep each run directory for inspection |
| `--work-dir <dir>` | where run directories are made (default: the temp directory) |

Results go to `evals/results/<time>/` as `meta.json`, `results.jsonl` and
`table.md`. `--resume` refuses a different model, worker, repeat count, effort,
budget or Claude version.

Changing Bullpen does not change what Claude does alone, so there is no need to
pay for that arm again: `--reuse-alone evals/results/<earlier>` copies its saved
runs. It refuses a different model, effort, budget or Claude version, and runs a
task again if its prompt or starting files changed. Results saved before this
option exist without that fingerprint; they are reused with a notice. A run to
measure variation should leave the option out.

Inherited `CLAUDE*` variables are removed from runs, except sign-in and platform
settings (`CLAUDE_CONFIG_DIR`, `CLAUDE_CODE_OAUTH_TOKEN`, the Bedrock, Vertex and
Foundry switches, `CLAUDE_CODE_GIT_BASH_PATH`). If a run started from the desktop
app cannot sign in, log in with `claude` and run the evals from a plain terminal.
Both arms may spend up to the task timeout (30 minutes) in one shell command.

Claude Code loads `CLAUDE.md` files from every directory above a run, so a real
batch is refused when `--work-dir` has any above it.

On Windows, `claude.cmd` (an npm launcher) is refused; pass the `.exe`.

## Safety

Each run uses a fresh temporary directory. Claude runs with `acceptEdits` and an
allow list: file tools, skills, `npm test`, `node`, `git status`, `git diff` and
`bullpen`. Permission checks are never bypassed, and personal settings, plugins
and MCP servers are not loaded. **Allowing `node` lets the model run any code as
you.** The temporary directory keeps files apart by convention; it is not a
sandbox. Run evals only on a machine and account where that is acceptable.

The hidden checks live outside the run directory. They are hidden by location,
not by enforcement.

## Not verified until a real pilot

- That the desktop app's bundled executable logs in when run headless.
- That the flags behave as documented on Windows, and the project skill loads
  with `--setting-sources project`.
- Where the headless session file is written.
- That the allow list is enough for the Bullpen arm.
- That user-level skills stay out of both arms.
- That a timed-out run leaves no worker running on macOS or Linux.
- Anything on macOS or Linux; only Windows has been run.

After the pilot, check `results.jsonl`: the Bullpen run should show
`"delegated": true` and both runs a token count.

## Adding a task

`tasks/<id>/` holds `task.md` (front matter `id`, `class`, `verify`, `files`,
`timeout_sec`, then the request), `check.mjs` (exit 0 to pass, never changes the
workspace), `solution/` (a reference overlay that must pass) and optionally
`files/` (applied before the run) and `mutants/` (seeded bugs). The tests in
`test/unit/evals-checks.test.ts` check that every task fails untouched and passes
with its solution.
