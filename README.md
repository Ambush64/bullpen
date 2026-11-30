# Bullpen

**Status: prealpha (Phase 3 code complete; automatic orchestrator measurement
still open).** Interfaces may change.

Bullpen is an Agent Skill plus a CLI. It lets an expensive orchestrator agent
(Claude Code, Codex, OpenCode) hand a bounded coding task to a cheaper or free
coding-agent CLI. The worker runs in an isolated git worktree and returns a
small `report.json` instead of its whole session. Bullpen runs the brief's
verify command before a run can be landed and logs a measured token ledger.

Phase 2 adds a router (task-class chains, privacy/cost filters, cooldowns,
three-hop fallback), `bullpen doctor`, `--parallel`, an ACP transport through
`acpx`, mode/hook/slash-command plumbing, and new backends: `kimi`, `qwen`,
`vibe`, `agy` (unverified), `local` and `openrouter-free` (unverified).

Phase 3 adds a tolerant Claude session JSONL usage parser, `bullpen report`
(table/JSON, `--since`, `--repo`), repo-local `bullpen init` installers for
Claude/Codex/OpenCode, Claude plugin manifests, and an optional `claude` worker
backend for non-Claude orchestrators. The parser and ledger fields are ready;
wiring a live session file into `delegate` is the remaining measurement task.

## Status and roadmap

**Done:** Phase 0 backend verification, Phase 1 MVP, Phase 2 router/fallback/
doctor/parallel/ACP/mode, and Phase 3 code: session parser, report, repo-local
init, plugin manifests and an optional `claude` backend. Build, lint, typecheck
and 112 tests pass.

**Next:** automatic brief/review token capture from a live orchestrator session,
then real Codex/plugin validation and output-shape checks for the unverified
backends.

See [`ROADMAP.md`](ROADMAP.md) for the detailed what-is-done / what-is-left
handoff, backend matrix, known deviations and agent quick-start.

## Install from source

```bash
git clone <your-fork-url> bullpen
cd bullpen
npm install
npm run build
npm link          # optional: makes `bullpen` available on PATH
bullpen doctor
```

Node >= 20 is required.

## Usage

```bash
bullpen doctor                 # detect, auth smoke test, cooldown state (10 min cache)
bullpen doctor --quiet         # one line, or only problems
bullpen backends

bullpen delegate --brief brief.md                 # auto router
bullpen delegate --brief brief.md --backend kilo  # pin one backend
bullpen delegate --brief a.md --brief b.md --brief c.md --parallel 3
bullpen status
bullpen land <run-id>
bullpen discard <run-id>

bullpen report                 # ledger totals and per-backend success
bullpen report --since 7d --json
bullpen report --repo . --since all

bullpen init --claude          # repo-local skill, /bullpen command and hook file
bullpen init --codex           # .codex skill + marked AGENTS.md block
bullpen init --opencode        # .opencode skill + marked AGENTS.md block
bullpen init --claude --force  # refresh copies

bullpen mode on                # global flag
bullpen mode on --repo         # repo-local override
bullpen mode status
```

`bullpen init` never edits global config or `.claude/settings.json`; the Claude
hook is copied as a file and the note explains how to wire it. The repo is also
a Claude plugin/marketplace (`.claude-plugin/` and `hooks/hooks.json`) using the
standard `skills/` and `commands/` layout.

`bullpen report` labels every avoided/net-saved number as an estimate. Real
orchestrator `brief`/`review` token capture is supported by the ledger API, but
the delegate path still writes `estimate` until a live session snapshot is
wired in.

Write a brief with `skills/bullpen/references/brief-template.md`. It must list
the files the worker may touch and a `verify` command. Worker edits happen only
in `.bullpen/wt/<run-id>`; the main working tree is untouched until `land`.
Bullpen never pushes or adds remotes, and refuses to land a run whose verify
did not pass.

The ledger is written to `~/.bullpen/ledger.jsonl`. Set `BULLPEN_HOME` to
redirect it (the tests use a temp dir). Cooldowns and unhealthy marks live in
`~/.bullpen/state.json`; `bullpen doctor --reset` clears them.

## Router

`--backend auto` (the default) picks the first healthy backend for the brief's
`class`:

| Class | Chain |
| --- | --- |
| explore | agy → opencode → kilo → local |
| tests / boilerplate / docs | opencode → kilo → openrouter-free → local → codex |
| refactor / migration | opencode → kilo → codex → kimi |
| bugfix | codex → opencode → kimi |
| review | codex → kimi → opencode |

Filters: `privacy: private` excludes backends whose `trains_on_data` is not
`no`; `max_cost_usd: 0` excludes `paid` backends. A rate limit or quota error
sets a cooldown and moves to the next hop; auth errors mark the backend
unhealthy; a crash is retried once on the same backend; a verify failure stops
the run. At most three distinct backends are tried.

`acp:<agent>` is synthesized on demand and runs
`acpx --approve-all <agent> exec "<prompt>"`.

## Safety

- Worktree isolation per run; no edits to your working tree during `delegate`.
- Hard timeout per run; the whole process group is killed on timeout.
- Worker env strips `*_KEY`, `*_TOKEN` and `*_SECRET`.
- Briefs are linted for missing `files`/`verify`, `.env` paths and obvious
  secrets.
- No `git push`, no remotes, no package installs.
- Per-backend lock files serialize concurrent runs of the same backend.

See `ROADMAP.md` for the full handoff/roadmap and `docs/backendfindings.md` for
the verified backend flags.
