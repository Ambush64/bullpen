# Bullpen roadmap and handoff

Last updated: 2026-11-30
Branch: `phase3`
Status: **Phase 3 implementation complete; real Codex/plugin validation
remains open.**
The Claude session JSONL parser, `bullpen report`, `bullpen init` for
Claude/Codex/OpenCode, the Claude plugin manifests, an optional `claude`
worker backend and brief/review token capture (`bullpen mark`) are in place.
`npm run build`, `npm run lint`, `npm run typecheck` and `npm test` pass
(34 test files, 263 tests). An earlier manual smoke test installed the Claude
files into a temp repo, ran `report --json`, and `npm pack --dry-run` confirmed
`.claude-plugin/` is in the package.

Phase 3 commits on this branch:

- `a51fd5b` feat(measure): parse Claude session usage
- `a6729aa` feat(report): summarize ledger savings and success rates
- `c885869` feat(init): install Bullpen skill for Claude, Codex and OpenCode
- plugin packaging (`feat(plugin): ...`) and the optional `claude` backend are
  committed after this doc refresh.

Phase 2 commits are on `phase2` and are included here:

- `ef8c39a` feat(backends): add Phase 2 backend roster and ACP synthesis
- `aac245a` feat(core): add router, state, locks and ACP transport
- `79a0700` feat(delegate): route, fall back and run briefs in parallel
- `5d47d14` feat(cli): add doctor, mode and parallel delegate flags
- `d2145b7` feat(agent): add Bullpen mode hook and slash command
- `c57bc12` docs: document Phase 2, backend findings and roadmap

This file is the fast on-ramp for another agent or maintainer. `PLAN.md` is the
source of truth for contracts, the backend roster and phase exit criteria. This
file records what is actually built, what is verified, what is still open, and
how to continue without re-discovering the environment.

## 0. Status at a glance

**Done**

- [x] Phase 0: verified opencode and codex flags. Phase 2 installed and verified
  kilo, qwen, kimi, vibe and acpx; `agy` has no public CLI.
- [x] Phase 1: MVP CLI, schemas, worktrees, runner, parsers, verify, report,
  ledger, four backends, SKILL and tests.
- [x] Phase 2: router/fallback, doctor, parallel briefs, ACP transport,
  mode/hook/slash commands, and six new backend definitions.
- [x] Phase 3 code: Claude session JSONL parser, ledger reader, `bullpen report`
  (table/JSON), `bullpen init` for Claude/Codex/OpenCode, Claude plugin
  manifests, plugin hook wiring, and an optional `claude` worker backend.
- [x] Build, lint, typecheck and the full automated test suite pass (24 files,
  162 tests); manual CLI smoke tests passed for doctor, parallel delegate,
  land/discard/status, report, init, and `npm pack --dry-run`.
- [x] Brief/review token capture from a live Claude Code session
  (`bullpen mark`; design in `docs/superpowers/specs/`). Also fixed the session
  parser counting each message once per content line.
- [x] Handoff docs: this roadmap, README, SKILL and backend findings.

**Left (in order)**

- [x] Avoided tokens are credited to landed runs only.
- [ ] Verify the unverified backend output/token shapes with one real call per
  backend; tighten parsers and findings.
- [ ] Verify `agy` (no public CLI found), `local` (needs Ollama) and
  `openrouter-free` (needs OpenRouter auth).
- [ ] Phase 4: fixture repo, paired evals, published savings table. The harness
  (`evals/`) is built and tested with a stand-in; the real pilot and full batch
  have not been run.
- [ ] Phase 5: npm/plugin launch and launch docs.
- [ ] Phase 6: MCP server, ACP agent mode, learned routing, team config.

**External blockers / not installed here**

- `agy`: npm `agy`/`antigravity` are empty placeholders; no verified CLI.
- `local`: Ollama is not installed.
- `openrouter-free`: OpenRouter auth is not configured in OpenCode.
- `claude`: CLI not installed here; the optional backend follows the official
  CLI reference but its JSON/usage shape is unverified locally.
- Real model calls were deliberately not used in automated tests.

## 1. What Bullpen is

Bullpen is an Agent Skill plus a TypeScript CLI (`agentbullpen`, binary
`bullpen`). An expensive orchestrator (Claude Code, Codex, OpenCode) writes a
small, bounded `brief.md`; Bullpen runs a cheaper worker CLI in an isolated git
worktree, runs the brief's `verify` command, and returns a small
`.bullpen/runs/<run-id>/report.json`. The orchestrator reads the report, not the
worker's whole session.

Core invariants:

- The user's working tree is untouched during `delegate`.
- Every run has a hard timeout; the process group is killed on timeout.
- Worker env strips `*_KEY`, `*_TOKEN` and `*_SECRET`.
- Briefs are linted for missing `files`/`verify`, `.env` paths and obvious
  secrets.
- No `git push`, no remotes, no package installs, no global config edits.
- `land` only accepts a `success` report.
- Tests never call real model CLIs; the `fake` backend is deterministic.

## 2. Current commands

```bash
bullpen mark [--session <jsonl>]
bullpen delegate --brief brief.md
bullpen delegate --brief brief.md --backend kilo
bullpen delegate --brief a.md --brief b.md --brief c.md --parallel 3
bullpen doctor [--quiet|--json|--refresh|--reset]
bullpen report [--since all|30m|24h|7d|2w|<iso-date>] [--repo <dir>] [--json]
bullpen init --claude|--codex|--opencode [--repo <dir>] [--force]
bullpen mode on|off|status [--repo <dir>]
bullpen backends [--json]
bullpen status [--json] [--repo <dir>]
bullpen land <run-id> [--repo <dir>]
bullpen discard <run-id> [--repo <dir>]
```

`delegate`, `land` and `discard` also accept `--session <jsonl>` for token
capture.

`init` copies the skill and slash command into repo-local Claude/Codex/OpenCode
folders and adds one marked `AGENTS.md` block for Codex/OpenCode. It never edits
global config or `.claude/settings.json`; the Claude hook is installed as a file
and the note tells the user how to wire it. Use `--force` to refresh copies and
replace the marked block.

The repo is also a Claude plugin/marketplace: `.claude-plugin/plugin.json`,
`.claude-plugin/marketplace.json`, and `hooks/hooks.json`. The manifests use the
standard `skills/` and `commands/` layout and set `defaultEnabled: false`.

`--backend auto` is the default. `acp:<agent>` is synthesized on demand:
`acpx --approve-all <agent> exec "<prompt>"`.

## 3. Repo map

| Path | Purpose |
| --- | --- |
| `src/cli.ts` | commander entry point and command wiring |
| `src/commands/delegate.ts` | brief parse, router loop, worker attempt, verify, report, parallel fan-out |
| `src/commands/doctor.ts` | detect, auth probes, 10-minute cache, cooldown/unhealthy state |
| `src/commands/mode.ts` | global/repo mode files |
| `src/commands/report.ts` | ledger aggregation, `--since`/`--repo` filters, table/JSON |
| `src/commands/init.ts` | repo-local Claude/Codex/OpenCode skill installers |
| `src/commands/backends.ts` | backend table |
| `src/commands/status.ts`, `land.ts`, `discard.ts` | run lifecycle |
| `src/commands/mark.ts` | start measuring a brief |
| `src/core/router.ts` | chains, privacy/cost filters, cooldown/unhealthy skip, 3-hop limit |
| `src/core/state.ts` | `~/.bullpen/state.json` (cooldowns, unhealthy marks) |
| `src/core/lock.ts` | cross-process `O_EXCL` locks |
| `src/core/registry.ts` | backend YAML schema/loading, `acp:<agent>` synthesis |
| `src/core/workspace.ts` | worktree create/reset/stage/commit/land/discard |
| `src/core/runner.ts` | spawn, timeout/process-group kill, env stripping |
| `src/core/transports/native.ts` | native command templates |
| `src/core/transports/acp.ts` | ACP wrapper over the native runner |
| `src/core/parsers/` | tolerant text/json/jsonl normalization |
| `src/core/verify.ts` | verify command execution |
| `src/core/report.ts` | report schema, summary trimming, report IO |
| `src/core/ledger.ts` | `~/.bullpen/ledger.jsonl` schema, append and read |
| `src/core/measure/claude-session.ts` | tolerant Claude session JSONL usage parser |
| `src/core/measure/session-file.ts` | locate the current session file |
| `src/core/measure/capture.ts` | per-session counted state; brief and review charging |
| `src/core/brief.ts` | brief schema, parsing, secret linting |
| `backends/*.yaml` | declarative backend definitions (including optional `claude`) |
| `skills/bullpen/` | SKILL.md and brief template |
| `hooks/user-prompt-submit.sh` | mode-aware Claude Code hook |
| `hooks/hooks.json` | plugin hook wrapper using `${CLAUDE_PLUGIN_ROOT}` |
| `commands/bullpen.md` | `/bullpen` slash command |
| `.claude-plugin/` | Claude plugin manifest and marketplace entry |
| `docs/backendfindings.md` | verified CLI flags and install notes |
| `test/fixtures/fakebackend.mjs` | deterministic worker behaviors |
| `test/unit/*.test.ts` | unit tests (router, state, lock, doctor, mode, ACP, etc.) |
| `test/e2e/delegate-land.test.ts` | delegate → land → status e2e |

## 4. Contracts (unchanged)

- **Brief** (`PLAN.md` §4.1): `title`, `class`, `files`, `verify`,
  `timeout_sec`, `privacy`, `max_cost_usd`, body.
- **Report** (`PLAN.md` §4.2): `run_id`, `status`, `backend`, `model`,
  `attempts`, `summary`, `files_changed`, `diffstat`, `verify`, `risks`,
  `worker_tokens`, `duration_sec`, `worktree`, `branch`.
- **Backend** (`PLAN.md` §4.3): id, name, binary, detect, transport, command,
  prompt_via, output, cost_tier, trains_on_data, models, quota, classes, notes.
  Phase 2 adds an optional `auth_check` field (safe non-billable probe) and
  synthesizes `acp:<agent>` without a YAML file.
- **Ledger** (`PLAN.md` §4.4): one JSON object per line in
  `~/.bullpen/ledger.jsonl`. `delegate` writes `session-jsonl` lines with brief
  tokens after `bullpen mark`, else `estimate`. `land`/`discard` append a newer
  line with review tokens; readers keep the last line per `run_id`.

State lives in `~/.bullpen/state.json`; doctor cache in `~/.bullpen/doctor.json`;
per-session counts in `~/.bullpen/sessions/`; locks in `~/.bullpen/locks/`. `BULLPEN_HOME` overrides all of them (tests use a
temp dir).

## 5. Phase status

### Phase 0 — verify reality

- [x] opencode and codex flags verified.
- [x] Kilo, Qwen, Kimi, Vibe, acpx installed and flags verified in Phase 2.
- [x] `agy` not available; npm names are placeholders.
- [x] Findings in `docs/backendfindings.md`.
- [ ] Real model calls / token-usage shapes for most backends (deliberately not
  run in tests).

### Phase 1 — MVP

- [x] TS scaffold, CLI, zod schemas.
- [x] worktree create/land/discard + state marker.
- [x] runner + native transport + text/json/jsonl parsers.
- [x] opencode, kilo, codex, fake backends.
- [x] delegate/land/discard/status.
- [x] verify + report + worker-side ledger.
- [x] SKILL.md + brief template.
- [x] Unit/e2e tests with the fake backend.

### Phase 2 — router and reliability

- [x] Router chains, privacy/cost filters, cooldown state, error
  classification, 3-hop limit (`src/core/router.ts`).
- [x] `doctor` detect + safe auth probes + 10-minute cache + `--reset`.
- [x] New backends: `kimi`, `qwen`, `vibe`, `agy`, `local`,
  `openrouter-free` (last three unverified; see matrix).
- [x] ACP transport via `acpx` and synthesized `acp:<agent>` backends.
- [x] `--parallel N` (max 4) with per-backend locks.
- [x] `mode on|off|status`, UserPromptSubmit hook, `/bullpen` slash command.
- [x] Exit tests: fake 429 falls through to the next backend; 3 parallel
  briefs create 3 worktrees.

### Phase 3 - measurement and portability (implemented; Codex check open)

- [x] Claude session JSONL parser + orchestrator-side ledger fields
  (`src/core/measure/claude-session.ts`, `appendLedger` accepts token counts).
- [x] `bullpen report` (table + `--json`, `--since`, `--repo`).
- [x] `init --claude | --codex | --opencode` (installs skill/hook or AGENTS.md
  block; idempotent, `--force`, never edits settings.json/global config).
- [x] Claude plugin packaging (`.claude-plugin/plugin.json`,
  `.claude-plugin/marketplace.json`, `hooks/hooks.json`); manifest shape checked
  against the official plugin reference. `claude plugin validate` was not run
  because the `claude` CLI is not installed here.
- [x] `claude` backend for non-Claude orchestrators (`backends/claude.yaml`,
  documented flags, explicit pin only; not installed/verified locally).
- [ ] Codex-as-orchestrator path exercised end-to-end with a real Codex session
  (init and AGENTS.md are tested; no real model call was made).
- [x] Brief/review token capture from a live Claude Code session
  (`bullpen mark`).

Exit: `bullpen report` shows real orchestrator token deltas, and the skill works
from Codex.

### Phase 4 — evals and proof

- [x] Fixture repo + 12 tasks (5 tests, 2 refactor, 2 bugfix, 1 migration,
  1 docs, 1 explore), hidden checks and a harness (`npm run eval`, see
  `evals/README.md`).
- [ ] Paired runs: Claude-alone vs Bullpen; real tokens, pass rate, wall time.
- [ ] Calibrate the avoided-cost estimate; tune chains and delegation rules.

Exit: published results table; fix task selection if net savings < 30%.

### Phase 5 — launch

- [ ] README with problem, GIF, results table, one-line install, working backend
  table, ToS notes.
- [ ] Publish to npm, tag v0.1.0, add to Claude plugin marketplace + skills.sh.
- [ ] Launch posts and `CONTRIBUTING.md` ("add a backend in one YAML").

### Phase 6 — post-launch

- [ ] Weekly backend health check (CI `doctor` + manual free-tier review).
- [ ] `bullpen mcp` MCP server mode.
- [ ] Expose Bullpen as an ACP agent.
- [ ] Learned routing by historical success per class/backend.
- [ ] Team config (`.bullpen/config.yaml`): allowed backends, privacy defaults.
- [ ] Freebuff/Amp adapters when official headless modes exist.

## 6. Backend matrix

| Backend | Installed here | Flags verified | Cost tier | Trains | Notes |
| --- | --- | --- | --- | --- | --- |
| `opencode` | yes | yes | free | maybe | `--auto`; text output; JSON shape unverified |
| `claude` | no | documented | separate_pool | maybe | `-p --output-format json --permission-mode acceptEdits`; explicit pin only; not installed here |
| `kilo` | 7.8.40 | yes | free | maybe | `run --auto --format json`; JSON shape unverified |
| `codex` | 0.161.0 | yes | separate_pool | maybe | `exec --json -s workspace-write`; usage shape unverified |
| `kimi` | 2.8.1 | yes | paid | maybe | `-p` (not `--print`), stream-json, `--auto` |
| `qwen` | 0.28.7 | yes | paid | maybe | positional prompt, `-y`, JSON output; OAuth retired |
| `vibe` | 3.1.5 | yes | free | maybe | `-p`, `--output json`, `--auto-approve`, `--max-turns` |
| `agy` | no | no | free | maybe | npm names are placeholders; non-TTY may hang |
| `local` | opencode yes, Ollama no | partial | local | no | needs Ollama + pulled model |
| `openrouter-free` | opencode yes, auth no | partial | free | maybe | model id/provider prefix unverified |
| `fake` | yes (Node) | n/a | free | no | tests only |

`privacy: private` excludes every `maybe`/`yes` backend, so in practice only
`local` (or an explicit `trains_on_data: no` backend) is eligible. `max_cost_usd:
0` excludes `paid` backends (kimi, qwen, explicit `acp:*`).

## 7. How to run and verify

```bash
npm install
npm run build
npm run lint
npm run typecheck
npm test
```

Manual smoke test (uses the fake backend; no network):

```bash
bullpen doctor --quiet
bullpen backends
bullpen delegate --brief brief.md --backend fake
bullpen status
bullpen land <run-id>
```

For the Phase 2 exit behavior, tests cover:

- `test/unit/delegate-router.test.ts`: 429 → next backend, cooldown skip,
  crash retry, 3 parallel briefs → 3 worktrees.
- `test/unit/router.test.ts`: chains, privacy/cost, cooldown/unhealthy,
  explicit pinning, hop limit, ACP synthesis.
- `test/unit/doctor.test.ts`: detect, auth pass/fail, cache, reset.
- `test/unit/state.test.ts`, `test/unit/lock.test.ts`,
  `test/unit/mode.test.ts`, `test/unit/acp.test.ts`.

### Phase 2 manual verification (2026-11-30)

- `bullpen doctor --json` with a temp `BULLPEN_HOME` detected opencode, codex,
  kilo, kimi, qwen, vibe and fake; `agy` was missing. Auth probes were `ok` for
  codex, kilo and opencode; the rest were `skipped`. No probe output was printed
  or stored.
- A temp repo with three briefs ran
  `bullpen delegate --brief ... --parallel 3 --backend fake` and produced three
  distinct run ids, three worktrees and three success reports in about 2s each.
  The main `target.txt` stayed at `initial\n`.
- `bullpen land <run-id>` merged one run, `bullpen discard` removed the other
  two worktrees, and `bullpen status` showed `landed` / `discarded` correctly.
- `npm test`: 16 files, 87 tests passed (~23s wall time). `npm run build`,
  `npm run lint` and `npm run typecheck` also pass.

## 8. Known deviations and technical debt

1. **Kimi flag correction:** PLAN.md says `kimi --print -p`; Kimi 2.8.1 has no
   `--print`. The YAML uses `kimi -p ... --output-format stream-json --auto`.
2. **ACP approval:** synthesized ACP backends add `--approve-all` before the
   agent so headless edits work inside the isolated worktree.
3. **`auth_check` is a contract extension:** optional field used by doctor. It
   reads only exit codes and never stores output. `opencode auth list` and
   `kilo auth list` are weak smoke tests; a successful probe does not
   auto-clear an unhealthy mark. Use `doctor --reset` after fixing credentials.
4. **Output shapes unverified:** opencode JSON stream, kilo JSON, qwen JSON,
   vibe JSON, kimi stream-json, codex usage events. Parsers fall back to text.
5. **`local` / `openrouter-free` are unverified:** no Ollama install and no
   OpenRouter auth were available.
6. **`agy` is unverified:** no public CLI found; npm packages are placeholders.
7. **Lint scope:** `npm run lint` covers JS/MJS only because
   `typescript-eslint` is not an allowed dependency. TS is covered by
   `npm run typecheck`.
8. **Env stripping is suffix-based:** `AWS_ACCESS_KEY_ID` is not stripped; there
   is no per-backend `env_passthrough` allowlist yet. This is a Phase 3+
   hardening item (API-key backends will need it).
9. **State writes are best-effort in delegate:** a state-write failure does not
   hide the worker result; it is swallowed after the attempt.
10. **Parallel fan-out shares one `--backend`:** per-brief backend overrides are
    not exposed in the CLI yet. The API can be extended later.
11. **Token capture limits:** Claude Code only; all usage from `mark` to
    `delegate` and from the end of `delegate` to `land`/`discard` is counted;
    land or discard before the next `mark` or the review goes uncounted; a
    rejected brief's share of a batch is not recorded; subagent transcripts are
    not read; session detection is checked only in the Claude desktop app.
12. **Plugin manifests are not validated by the real CLI:** `claude` is not
    installed here, so `claude plugin validate` was not run. The manifest uses
    the documented standard layout and is covered by JSON/path tests.
13. **`claude` backend is unverified:** documented flags only; no local install.
14. **No real model call in tests:** all automated tests use the fake backend.
    Real calls are opt-in and should be run manually with disposable worktrees.

## 9. Security rules for the next agent

- Never read, print, copy or commit API keys, tokens or `.env` contents.
- Never run `git push`, add remotes, publish to npm, or modify global config.
- Never install packages into this project without asking; the dependency list
  is deliberately small.
- Never call real backend CLIs in automated tests.
- Keep the user's working tree untouched during `delegate`.
- Use `BULLPEN_HOME` temp dirs in tests; never write the real `~/.bullpen`.
- Do not edit `PLAN.md` contracts without asking; add optional fields only when
  a phase requirement needs them (as with `auth_check`).

## 10. Good first next tasks (Phase 3 follow-up)

1. Check `bullpen mark` session detection in terminal Claude Code.
2. Run `claude plugin validate .` on a machine with Claude Code installed and
   fix any warnings; then verify `npx skills add` against the repo.
3. Add a real Codex-as-orchestrator smoke test: `bullpen init --codex`, write a
   brief with AGENTS.md guidance, run one fake-backend delegate, then one
   disposable real Codex-orchestrated task.
4. Re-check the unverified output shapes with one real call per backend, then
   tighten the parsers and update `docs/backendfindings.md`.
5. Add a per-backend `env_passthrough` allowlist and strip `AWS_ACCESS_KEY_ID`
   style credentials.

## 11. Progress log

- **2026-11-28 — Phase 0:** verified opencode v2.0.32 and codex-cli 0.161.0
  flags; wrote `docs/backendfindings.md`.
- **2026-11-29 — Phase 1:** MVP CLI, schemas, worktrees, runner, parsers,
  verify, report, ledger, four backends, SKILL and 51 tests. All Phase 1
  checks passed.
- **2026-11-29 — Phase 2 start:** installed Kilo 7.8.40, Qwen 0.28.7, Kimi
  2.8.1, Vibe 3.1.5 and acpx 0.23.0; `agy` unavailable.
- **2026-11-30 — Phase 2 complete:** router/fallback, doctor, parallel briefs,
  ACP, mode/hook/slash, six new backends. Build, lint, typecheck and 87 tests
  pass. Manual `doctor`, `--parallel 3`, `land`, `discard` and `status` smoke
  tests pass. Six commits on `phase2` (see top of this file).
- **2026-11-30 - Phase 3 code:** Claude session JSONL parser, ledger reader,
  `bullpen report` (table/JSON, `--since`, `--repo`), repo-local `init` for
  Claude/Codex/OpenCode, Claude plugin manifests and plugin hook wiring, and an
  optional documented `claude` backend. Added tests for parser, report, init,
  plugin manifests and measured ledger lines.
- **2026-11-30 - token capture:** `bullpen mark`, per-session counting,
  review ledger lines, and a parser fix (usage was counted once per content
  line, about 2.8x too high on a real session). 153 tests pass.
- **2026-11-30 - landed savings:** avoided tokens count only after `land`;
  `report` ignores credit on older failed lines. 162 tests pass.
- **2026-11-30 - eval harness:** `evals/` fixture, 10 tasks, headless runner and
  result table. No real model run yet. 250 tests pass.
- **2026-11-30 - first real runs:** fixed npm `.cmd` launchers not starting on
  Windows, workers taking their project from an inherited `PWD` (Kilo edited the
  main tree), and Kilo's event log landing in the report summary. A real Kilo
  delegation with `kilo/kilo-auto/free` then succeeded; the default model needed
  a sign-in. The eval pilot stopped at "Not logged in" for both arms. 260 tests
  pass.
- **2026-11-30 - first eval pilot:** after sign-in, runs inherited a stray
  `CLAUDE.md` above the temp folder and were blocked on a Windows short path;
  both fixed (`--work-dir`, canonical paths). One valid pair (`tests-shipping`,
  Haiku, low effort, Kilo worker): both passed; orchestrator tokens 19,584 alone
  vs 35,677 with Bullpen (82% more), 22s vs 212s. 263 tests pass.
- **2026-11-30 - cheaper delegation:** the pilot's overhead was eight turns, a
  brief written twice and a verbose skill. Added `delegate --goal` (no brief
  file), `land latest --if-clean`, a compact command output, an out-of-scope
  file risk, a shorter skill with a size rule, and worker rules for test
  coverage and short risk lists. Real Haiku runs, one Bullpen run per size:
  one test module 13,696 tokens vs 19,584 and 30,861 alone; three modules
  17,710 vs 44,738 and 47,550 (results in `README.md`, "When to delegate"). One
  earlier three-module run missed a seeded bug despite a passing verify. The
  short-risk-list rule was added after these runs and has not been run for real.
- **2026-11-30 - suggest:** `bullpen suggest` gives a local verdict (delegate,
  do it yourself, unsure) from a prompt or Markdown file. Its limits and ratios
  rest on the few Haiku runs above and have not been tuned further.
- **2026-11-30 - eval reuse and small task:** `--reuse-alone` takes saved
  Claude-alone runs instead of repeating them, and `tests-tax` (about 40 lines)
  is there to test the lower size limit. Not yet run for real.
- **2026-11-30 - small task run:** `tests-tax`, Haiku, low effort, Kilo worker,
  one run each: alone 19,627 tokens, passed, 18s; Bullpen 22,630, failed (tests
  missed the `inherited-region` bug), 142s. Bullpen ran first on a cold prompt
  cache. It landed in one command, so the short-risk-list rule held this once.
- **2026-11-30 - review pass:** a `tests` run that verifies gets a second pass
  from the same worker to add missing tests, undone if it fails verify. Two real
  runs: `tests-suite` passed (29,094 tokens, 901s); `tests-tax` failed on the
  same bug (13,954 tokens, 321s). No quality gain shown, at a large time cost.
- **2026-12-01 - worker model and Claude review:** the review pass is now
  opt-in; added `bullpen revise` and `--flow review`; OpenCode's default model
  is now `deepseek-v4.1-flash-free`. With it, `tests-tax` and `tests-suite`
  passed at 14,088 and 14,053 tokens. Claude review with the Kilo free model:
  failed at 27,526 and passed at 33,854; `revise` was not used. A repeat of the
  DeepSeek runs passed both again: 13,928 and 23,936 (the latter on a cold
  cache).
- **2026-12-01 - Sonnet and worker note:** `suggest` now adds a worker note when
  it advises delegating. Sonnet, low effort, `tests-suite`, one run each: alone
  44,657 tokens ($0.22), Bullpen with DeepSeek 22,429 ($0.085); both passed. The
  alone run had a heredoc refused by the allow list.
- **2026-12-01 - landing and privacy fixes:** after two external reviews. Land
  refuses while git is mid-operation (a failed land used to abort the user's
  merge) and onto another branch; a run is checked from its recorded start, so
  worker commits no longer escape the file list; no-op and off-branch runs fail;
  `--private` applies to brief files; `.bullpen/` is locally excluded; the
  README safety claims are corrected. Open from the reviews: re-verify at land,
  missing risk lists treated as clean, `land latest` with parallel runs,
  `--if-clean` and savings estimates, real isolation.
- **2026-12-01 - upgrades 1 to 3 and 5:** linked `bullpen` onto PATH; added
  `bullpen run`, `delegate --background` and `bullpen wait`; landing reruns
  verify when the branch moved, refuses a missing risk list and an ambiguous
  `latest`; OpenCode backends read JSON events (real token counts, checked once
  with the free DeepSeek model; `local` and `openrouter-free` not run); failures
  are classified from error output only.
- **Next:** try it on a real project (other classes and models, repeats), a real
  sandbox, lock heartbeat for runs over 30 minutes, a real `revise`
  run, warm-cache fairness in the harness, repeats, other task
  classes and models, then real Codex/plugin
  validation and the remaining unverified backend shapes.
