# Bullpen

**Status: prealpha.** Phase 1 (MVP) only. Interfaces may change.

Bullpen is an Agent Skill plus a CLI. It lets an expensive orchestrator agent
(Claude Code, Codex, OpenCode) hand a bounded coding task to a cheaper or free
coding-agent CLI. The worker runs in an isolated git worktree and returns a
small `report.json` instead of its whole session. Bullpen runs the brief's
verify command before a run can be landed and logs a measured token ledger.

Phase 1 supports `opencode`, `kilo` (unverified, not installed during Phase 0),
`codex` and a deterministic `fake` backend for tests. There is no router,
fallback, ACP transport, hook or MCP mode yet.

## Install from source

```bash
git clone <your-fork-url> bullpen
cd bullpen
npm install
npm run build
npm link          # optional: makes `bullpen` available on PATH
bullpen backends
```

Node >= 20 is required.

## Usage

```bash
bullpen backends
bullpen delegate --brief brief.md --backend opencode
cat .bullpen/runs/<run-id>/report.json
bullpen land <run-id>
bullpen status
```

Write a brief with `skills/bullpen/references/brief-template.md`. It must list
the files the worker may touch and a `verify` command. Worker edits happen only
in `.bullpen/wt/<run-id>`; the main working tree is untouched until `land`.
Bullpen never pushes or adds remotes, and refuses to land a run whose verify
did not pass.

The ledger is written to `~/.bullpen/ledger.jsonl`. Set `BULLPEN_HOME` to
redirect it (the tests use a temp dir).

## Safety

- Worktree isolation per run; no edits to your working tree during `delegate`.
- Hard timeout per run; the whole process group is killed on timeout.
- Worker env strips `*_KEY`, `*_TOKEN` and `*_SECRET`.
- Briefs are linted for missing `files`/`verify`, `.env` paths and obvious
  secrets.
- No `git push`, no remotes, no package installs.

See `PLAN.md` for the full roadmap and `docs/backendfindings.md` for the
verified backend flags.
