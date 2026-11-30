# Bullpen — End-to-End Plan

> **Working name:** Bullpen ("Your ace plans. The bullpen pitches.")
> npm package: `agent-bullpen` · binary: `bullpen` · skill name: `bullpen`
> Rename freely. The name lives in `package.json`, `skills/bullpen/SKILL.md` and `.claude-plugin/*.json` only.

---

## 0. One-paragraph summary

Bullpen is an Agent Skill plus a small CLI. It lets an expensive orchestrator agent (Claude Code, Codex, OpenCode) hand bounded coding tasks to cheaper or free coding agents: OpenCode with free Zen models, Kilo, Codex on a ChatGPT plan, Kimi, Mistral Vibe, Antigravity, Qwen, or any agent that speaks ACP. Each worker runs in an isolated git worktree. The orchestrator gets back a small JSON report instead of reading the worker's whole session. Bullpen routes free backends first, tracks quotas, falls back automatically when a backend is out, and keeps a measured ledger of Claude tokens actually saved.

**Positioning:** a free-first, quota-aware router with measured savings. It is not another single-backend "delegate to Codex" skill, since OpenAI's official plugin and existing skills already cover that.

---

## 1. Goals and non-goals

### Goals
1. Cut orchestrator (Claude/Codex) token usage by **≥30% net** on suitable tasks, measured with real numbers rather than estimates.
2. Support **≥6 worker backends** behind one interface, with free backends preferred.
3. Fall back automatically when a backend is rate-limited, out of quota, broken or missing.
4. Work from **Claude Code, Codex CLI and OpenCode** as orchestrators (Agent Skills standard).
5. Be safe by default: worktree isolation, no pushes, timeouts, budget caps, and privacy modes.
6. Install in one command: `npx skills add <owner>/bullpen` or the Claude plugin marketplace.

### Non-goals (v1)
- No hosted service, account system or telemetry.
- No reuse of Claude subscription OAuth in any third-party tool (this violates Anthropic's terms).
- No PTY-scraping of interactive-only, ad-supported tools (Freebuff, Amp Free). Add them only when they ship an official headless mode.
- No GUI. CLI, skill and hooks only.
- No automatic merging to main. A human or the orchestrator lands the change.

---

## 2. Users and core use cases

| User | Use case |
|---|---|
| Claude Pro/Max user hitting weekly caps | Offload test writing, migrations, boilerplate and repo exploration to free models |
| Codex user | Use Codex as orchestrator and hand grunt work to OpenCode free models or Kimi |
| Cost-conscious team | Route by policy: private repos use only non-training backends |
| Power user | Fan out 3–5 parallel tasks across different backends, each in its own worktree |

### When to delegate (encode in SKILL.md)
**Delegate:** writing or extending tests, mechanical refactors with a test suite, migrations, boilerplate and scaffolding, docs and comments, repo exploration and "find all usages" summaries, lint/type-error cleanup, fixing a bug when a failing test already exists, second-opinion review.

**Keep in the orchestrator:** architecture and design decisions, ambiguous specs, security-sensitive code (auth, crypto, payments), anything under ~20 lines, cross-cutting changes without tests, final review and landing.

---

## 3. Architecture

```
Orchestrator (Claude Code / Codex / OpenCode)
  │  loads skills/bullpen/SKILL.md (when to delegate, how to brief, how to review)
  │
  ├─ bullpen delegate --brief brief.md [--backend auto|<id>] [--class <task-class>]
  │     │
  │     ├─ Router ── reads backends/*.yaml + state (quota/cooldown/health)
  │     │            picks first healthy backend in the chain for this task class + privacy mode
  │     │
  │     ├─ Workspace ── git worktree add .bullpen/wt/<run-id> -b bullpen/<run-id>
  │     │
  │     ├─ Transport
  │     │     ├─ ACP (via acpx) ── typed events: tool calls, diffs, thinking, done
  │     │     └─ Native headless ── command template + output parser per backend
  │     │
  │     ├─ Verifier ── runs the brief's verify command in the worktree (tests/lint/typecheck)
  │     │
  │     ├─ Reporter ── writes report.json (contract below), prints compact summary
  │     │
  │     └─ Ledger ── appends run to ~/.bullpen/ledger.jsonl
  │
  ├─ bullpen land <run-id>      (merge worktree branch into current branch, then cleanup)
  ├─ bullpen discard <run-id>
  ├─ bullpen status / doctor / report / backends
  └─ hooks/ (optional auto-mode: UserPromptSubmit injects routing reminder when ON)
```

### Key design decisions
| Decision | Choice | Why |
|---|---|---|
| Language | TypeScript, Node ≥ 20, ESM | npx distribution; acpx and most CLIs are npm; one runtime |
| Packaging | npm `agent-bullpen` + Agent Skill folder + Claude plugin manifest | Covers every install path |
| Backend definition | Declarative YAML per backend | Contributors add backends without touching core code |
| Transport | Native headless adapters **first** (stable), ACP via acpx **second** | acpx is alpha. Native flags are stable today. ACP becomes the default once proven. |
| Isolation | git worktree per run | Parallel-safe, reviewable, trivially discardable |
| Result channel | `report.json` with a ≤150-word summary + diffstat | Keeps orchestrator context small, which is where the savings come from |
| State | `~/.bullpen/` (config, state.json, ledger.jsonl) + `.bullpen/` per repo (worktrees, runs) | No server |
| Measurement | Parse orchestrator session logs (Claude Code `~/.claude/projects/*/*.jsonl` usage blocks) | Real numbers, not counterfactuals |

---

## 4. Contracts (lock these early)

### 4.1 Brief (input): `brief.md` front-matter + body
```markdown
---
title: Add unit tests for src/billing/invoice.ts
class: tests            # tests | refactor | migration | boilerplate | docs | explore | bugfix | review
files: [src/billing/invoice.ts, test/billing/]
verify: npm test -- test/billing
timeout_sec: 900
privacy: normal         # normal | private (excludes backends that may train on data)
max_cost_usd: 0         # 0 = free backends only
---
## Goal
...
## Constraints
- Do not modify files outside `files`.
- Do not add dependencies.
## Done when
- `npm test -- test/billing` passes and coverage of invoice.ts ≥ 80%.
```

### 4.2 Report (output): `.bullpen/runs/<run-id>/report.json`
```json
{
  "run_id": "2026-10-30T07-12-04Z-a1b2",
  "status": "success | failed_verify | worker_error | timeout | no_backend",
  "backend": "opencode",
  "model": "opencode/deepseek-v4-flash-free",
  "attempts": [{"backend": "openrouter-free", "result": "rate_limited"}],
  "summary": "≤150 words, written by the worker, trimmed by bullpen",
  "files_changed": ["test/billing/invoice.test.ts"],
  "diffstat": "1 file changed, 142 insertions(+)",
  "verify": {"cmd": "npm test -- test/billing", "exit_code": 0, "tail": "last 20 lines"},
  "risks": ["Mocked Stripe client; no live calls"],
  "worker_tokens": {"input": 182000, "output": 9100, "source": "reported|estimated|unknown"},
  "duration_sec": 211,
  "worktree": ".bullpen/wt/2026-10-30T07-12-04Z-a1b2",
  "branch": "bullpen/2026-10-30T07-12-04Z-a1b2"
}
```
Rule: the orchestrator reads **only** `report.json` by default. It opens the diff only when `status != success` or the risks need a look.

### 4.3 Backend definition: `backends/<id>.yaml`
```yaml
id: opencode
name: OpenCode
binary: opencode
detect: "opencode --version"
transport: native            # native | acp
acp_agent: opencode          # used when transport=acp (acpx name)
command: ["opencode", "run", "-m", "{model}", "{prompt}"]
prompt_via: arg              # arg | stdin | file
output: text                 # text | json | jsonl  (parser picks accordingly)
cost_tier: free              # free | separate_pool | paid | local
trains_on_data: maybe        # yes | no | maybe  (private mode excludes yes/maybe)
models:
  default: opencode/deepseek-v4-flash-free
  alternatives: [opencode/big-pickle, opencode/mimo-v2.5-free]
quota:
  kind: unknown              # unknown | requests_per_day | rolling_window
  cooldown_on: ["429", "rate limit", "quota", "out of extra usage"]
  cooldown_minutes: 60
classes: [tests, refactor, boilerplate, docs, explore, migration, bugfix]
notes: "Free Zen models may use data for training."
```
**Every flag in every YAML must be verified against `<binary> --help` in Phase 0.** CLIs change monthly.

### 4.4 Ledger line: `~/.bullpen/ledger.jsonl`
```json
{"run_id":"…","ts":"…","repo":"…","class":"tests","backend":"opencode","status":"success",
 "orchestrator_tokens_spent":{"brief":2100,"review":1400},
 "worker_tokens":191100,"est_orchestrator_tokens_avoided":150000,
 "net_saved_est":146500,"measurement":"session-jsonl|estimate"}
```
`land` and `discard` may append a newer line for a `run_id` with the review tokens; readers keep the last line per run. `est_orchestrator_tokens_avoided` is 0 until the run is landed, when `land` appends the estimate.

---

## 5. Backend roster (v1 targets)

Verify every row in Phase 0. Free tiers change often.

| id | Tool | Headless entry (verify) | Cost tier | Notes |
|---|---|---|---|---|
| `opencode` | OpenCode | `opencode run -m <model> "<prompt>"` | free (Zen free models) | Primary free workhorse |
| `openrouter-free` | OpenCode or Kilo pointed at OpenRouter `:free` | same as host | free (50 req/day; 1,000/day after a one-time $10) | Fallback only. An agent run uses many requests. |
| `kilo` | Kilo CLI (OpenCode fork) | `kilo run --auto --format json "<prompt>"` | free/paid by model | Good JSON event stream |
| `codex` | Codex CLI | `codex exec "<prompt>"` | separate_pool (ChatGPT plan) | Strong bugfixer, separate from Claude limits |
| `kimi` | Kimi Code CLI | `kimi --print -p "<prompt>" --output-format=stream-json` | paid (cheap) / BYOK | Exit codes signal retryable errors |
| `vibe` | Mistral Vibe | `vibe --prompt "<prompt>"` (+ turn/cost limits) | free tier limited / paid | Check auto-approve default per version |
| `agy` | Antigravity CLI | `agy -p "<prompt>" --output-format stream-json` | free (~20 req/day) | Known non-TTY hang bug. Wrap with a timeout and PTY fallback via acpx. |
| `qwen` | Qwen Code | `qwen -p "<prompt>"` | BYOK / local | Free OAuth retired. Use with OpenRouter or Ollama. |
| `local` | OpenCode + Ollama | `opencode run -m ollama/<model>` | local | Offline. Qwen3.x coder-class models. |
| `acp:*` | Any ACP agent via acpx | `acpx <agent> exec "<prompt>"` | per agent | Universal escape hatch |
| `claude` | Claude Code (for Codex/OpenCode orchestrators) | `claude -p "<prompt>"` | paid (programmatic credit pool) | Only when the orchestrator is not Claude |

**Explicitly deferred:** Freebuff (no headless CLI; SDK needs a paid key) and Amp Free (execute mode needs paid credits).

### Default routing chains (config-overridable)
| Task class | Chain (first healthy wins) |
|---|---|
| explore | agy → opencode → kilo → local |
| tests / boilerplate / docs | opencode → kilo → openrouter-free → local → codex |
| refactor / migration | opencode → kilo → codex → kimi |
| bugfix (failing test exists) | codex → opencode → kimi |
| review (second opinion) | codex → kimi → opencode (must differ from the model family that wrote the code) |
| `privacy: private` | removes backends where `trains_on_data != no` |
| `max_cost_usd: 0` | removes `paid` backends |

---

## 6. The SKILL.md (what the orchestrator reads)

`skills/bullpen/SKILL.md` must stay **< 200 lines**. Put details in `references/`.

Sections:
1. **Front-matter:** `name: bullpen`. The `description` must name the trigger phrases ("delegate", "offload", "save tokens", "bullpen", "have a cheaper agent do") and say "use when the bullpen mode flag is ON".
2. **When to delegate / when not to** (section 2 lists, condensed).
3. **Procedure:**
   1. `bullpen doctor --quiet` (cached for 10 min).
   2. Write `brief.md` using `references/brief-template.md`.
   3. `bullpen delegate --brief brief.md` (add `--parallel` for independent briefs).
   4. Read `report.json` only.
   5. If `success`: optionally `git diff --stat`, then `bullpen land <id>`. If `failed_verify`: read the verify tail, refine the brief once, retry. After 2 failures, do it yourself.
4. **Briefing rules:** self-contained, file-scoped, must include a `verify` command, no references to "the conversation above".
5. **Review rules:** trust the verify result, skim the diffstat, open full diffs only for risks or security-sensitive paths.
6. **Never:** delegate secrets or `.env` contents, push, land without verify passing (unless the class is `explore` or `docs`).

`references/`: `brief-template.md`, `backends.md` (auto-generated table), `review-checklist.md`, `troubleshooting.md`.

---

## 7. Auto-mode (solving "Claude ignores the skill")

Skills alone under-trigger, because the orchestrator already has edit tools and just starts coding.
- `bullpen mode on|off|status` writes `~/.bullpen/mode` (global) or `.bullpen/mode` (repo).
- `hooks/user-prompt-submit.sh` (Claude Code `UserPromptSubmit` hook): when the mode is ON, it prints one short context line: *"Bullpen mode ON: for tasks matching the delegate list in the bullpen skill, write a brief and run `bullpen delegate` before editing files yourself."*
- Slash commands (plugin): `/bullpen on`, `/bullpen off`, `/bullpen report`, `/bullpen <task>` (force delegation).
- The Codex equivalent is a line in AGENTS.md, which `bullpen init --codex` adds.

---

## 8. Measurement (the credibility feature)

1. **Orchestrator side (Claude Code):** before `delegate`, note the current session file and last usage block. After landing, read the new usage blocks. That gives `brief` and `review` token costs. Parse `~/.claude/projects/<proj>/<session>.jsonl` `message.usage` (input, output, cache_read, cache_creation).
2. **Worker side:** use the backend's reported token usage when it emits any (JSON or stats events). Otherwise estimate as chars/4 and mark it `estimated`.
3. **Avoided cost:** this is an estimate, and must be labeled so. Default model: `worker_input_tokens × 0.6 + worker_output_tokens`. Calibrate it in Phase 4 against paired runs (same task done by Claude alone).
4. `bullpen report [--since 7d]` prints runs, success rate per backend, and net saved. **Estimates are always labeled.**
5. **Eval harness** (`evals/`): 10 fixed tasks in a fixture repo. Run each (a) by Claude alone and (b) via bullpen. Record real session token deltas. Publish the table in the README.

---

## 9. Safety and failure handling

- Worktrees only. Never edit the user's working tree directly. Refuse to run if the repo has no commits.
- No `git push`, no remote operations, and no package installs unless the brief explicitly allows it.
- Hard timeout per run (default 900 s). Kill the whole process group on timeout.
- Strip env vars that match `*_KEY|*_TOKEN|*_SECRET` from the worker env, except those the backend YAML declares it needs.
- Don't put `.env*` files or secrets into briefs. The brief linter rejects obvious secrets with a regex check.
- Privacy mode `private` excludes `trains_on_data: yes|maybe`.
- **Error classification:** `rate_limited` / `quota` → cooldown and next backend. `auth` → mark unhealthy and tell the user. `crash` → retry once on the same backend, then move on. `verify_failed` → report back (no auto-hop, since the orchestrator decides).
- Max 3 backend hops per run. Max `--parallel 4` by default.
- Concurrency lock per backend (some free tiers are 1 concurrent request).

---

## 10. Repo layout

```
bullpen/
├─ PLAN.md
├─ README.md
├─ LICENSE (MIT)
├─ package.json            # name: agent-bullpen, bin: { bullpen: dist/cli.js }
├─ tsconfig.json
├─ src/
│  ├─ cli.ts               # commander-based entry
│  ├─ commands/            # delegate, land, discard, status, doctor, report, backends, mode, init
│  ├─ core/
│  │  ├─ brief.ts          # parse + lint brief.md
│  │  ├─ router.ts         # chain selection, filters, cooldowns
│  │  ├─ registry.ts       # load + validate backends/*.yaml (zod schema)
│  │  ├─ workspace.ts      # git worktree create/land/discard
│  │  ├─ runner.ts         # spawn, timeout, process-group kill, stream capture
│  │  ├─ transports/
│  │  │  ├─ native.ts
│  │  │  └─ acp.ts         # shells out to acpx
│  │  ├─ parsers/          # text, json, jsonl → normalized events
│  │  ├─ verify.ts
│  │  ├─ report.ts
│  │  ├─ ledger.ts
│  │  └─ measure/claude-session.ts
│  └─ util/
├─ backends/               # *.yaml
├─ skills/bullpen/
│  ├─ SKILL.md
│  └─ references/
├─ hooks/user-prompt-submit.sh
├─ .claude-plugin/plugin.json, marketplace.json
├─ commands/               # slash commands for the Claude plugin
├─ test/
│  ├─ unit/
│  ├─ fixtures/fake-backend.mjs   # deterministic stub worker (edits a file, prints JSON)
│  └─ integration/         # gated by BULLPEN_IT=1 and installed CLIs
└─ evals/
   ├─ fixture-repo/
   ├─ tasks/*.md
   └─ run-evals.ts
```

---

## 11. Roadmap (phases with exit criteria)

### Phase 0: Verify reality (2–3 days)
- [ ] Install and authenticate opencode, kilo and codex (plus any of kimi, vibe, agy, qwen you have).
- [ ] For each: record the exact headless invocation, output format, exit codes, the error text on rate limit, and whether it reports token usage. Save this to `docs/backend-findings.md`.
- [ ] Confirm the current free model IDs (`opencode models`, `https://opencode.ai/zen/v1/models`).
- [ ] Manually delegate 3 real tasks and note what broke.
- **Exit:** a findings doc with verified flags for at least 3 backends.

### Phase 1: MVP (week 1–2)
- [ ] Scaffold the TS project, CLI and zod schemas for brief, backend, report and ledger.
- [ ] `workspace.ts`: create, land and discard worktrees.
- [ ] `runner.ts` + native transport + text/json/jsonl parsers.
- [ ] Backends: `opencode`, `kilo`, `codex` + `fake` (tests).
- [ ] `delegate` (single backend, no fallback), `land`, `discard`, `status`.
- [ ] `verify.ts` + `report.json` + ledger (worker side only).
- [ ] SKILL.md v1 + brief template.
- [ ] Unit tests (fake backend) green in CI.
- **Exit:** from Claude Code, "/bullpen add tests for X" produces a passing worktree via opencode free, and Claude reads only report.json.

### Phase 2: Router and reliability (week 3–4)
- [ ] Router chains, filters (privacy, cost), cooldown state, error classification, hop limit.
- [ ] `doctor` (detect, auth smoke test, cache).
- [ ] Add backends: `kimi`, `vibe`, `agy`, `qwen`, `local`, `openrouter-free`.
- [ ] ACP transport via acpx (`transport: acp`), with `acp:<agent>` generic backends.
- [ ] `--parallel N` fan-out with per-backend concurrency locks.
- [ ] `mode on|off` + UserPromptSubmit hook + slash commands.
- **Exit:** with opencode deliberately rate-limited (fake 429), runs fall through to the next backend automatically. Running 3 parallel briefs gives 3 worktrees.

### Phase 3: Measurement and portability (week 5–6)
- [ ] Claude session JSONL parser + orchestrator-side ledger fields.
- [ ] `report` command (table + `--json`).
- [ ] `init --claude | --codex | --opencode` (installs the skill and hook or AGENTS.md line).
- [ ] Claude plugin packaging (`.claude-plugin/`), `npx skills add` compatibility check.
- [ ] Codex-as-orchestrator path tested end-to-end (`claude` backend available for non-Claude orchestrators).
- **Exit:** `bullpen report` shows real orchestrator token deltas, and the skill works from Codex.

### Phase 4: Evals and proof (week 7)
- [ ] Fixture repo + 10 tasks (3 tests, 2 refactor, 2 bugfix, 1 migration, 1 docs, 1 explore).
- [ ] Paired runs: Claude-alone vs Bullpen. Record real tokens, pass rate and wall time.
- [ ] Calibrate the avoided-cost estimate. Tune routing chains and the "when to delegate" list.
- **Exit:** a published results table. If net savings are < 30% on suitable tasks, fix task selection before launch.

### Phase 5: Launch (week 8)
- [ ] README: the problem, a 30-second GIF, the measured results table, install in 1 line, a table of supported backends that currently work, and ToS notes.
- [ ] Publish to npm, tag v0.1.0, and add to the Claude plugin marketplace + skills.sh.
- [ ] Post on r/ClaudeAI, r/ChatGPTCoding, Hacker News (Show HN) and X, with the results table first.
- [ ] `CONTRIBUTING.md`: "add a backend in one YAML file" guide + backend test checklist.

### Phase 6: Post-launch (ongoing)
- [ ] Weekly backend health check (GitHub Action that runs `doctor` against the YAMLs, plus a manual free-tier review).
- [ ] MCP server mode (`bullpen mcp`) for MCP-only orchestrators.
- [ ] Expose Bullpen itself as an ACP agent so it appears in Zed/JetBrains.
- [ ] Learned routing: weight chains by historical success per class per backend.
- [ ] Team config (`.bullpen/config.yaml` committed): allowed backends, privacy defaults.
- [ ] Freebuff / Amp adapters if and when they ship official headless modes.

---

## 12. Testing strategy

- **Unit:** brief parsing/linting, router selection under every filter combination, error classification from fixture stderr strings, report trimming, ledger writes, and the session JSONL parser (fixture files).
- **Fake backend:** `test/fixtures/fake-backend.mjs` has scripted behaviors (`success`, `429`, `crash`, `hang`, `bad-edit`) selected via env var. It drives all the integration logic without network access.
- **Integration (opt-in):** `BULLPEN_IT=1 npm run test:it` runs real backends on the fixture repo.
- **CI:** lint (eslint), typecheck (tsc), unit tests, and a fake-backend e2e on Linux and macOS.

---

## 13. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Free tiers disappear or shrink (they did in 2026: Gemini CLI, Qwen OAuth, Amp) | Declarative YAML, `doctor`, weekly health check, fallback chains, local backend |
| Delegation costs more than it saves on small tasks | "When not to delegate" rules, minimum task size, measured ledger, evals |
| Orchestrator ignores the skill | Mode toggle + hook + slash commands |
| Worker produces plausible but wrong code | Mandatory verify command, review checklist, different-family second opinion |
| ToS violations | Never reuse Claude OAuth outside Claude Code. No PTY-scraping of ad-supported free tiers. Each backend authenticates with its own official CLI. |
| Data leakage to training-enabled free models | `privacy: private`, a `trains_on_data` field, and a README warning |
| acpx instability | Native transport is the default. ACP stays opt-in until stable. |
| CLI flag drift | Phase 0 verification, `doctor` smoke tests, versioned YAML |

---

## 14. Success metrics

- v0.1: ≥3 working backends, ≥30% measured net orchestrator-token savings on the eval suite, ≥80% verify pass rate on suitable tasks.
- 30 days post-launch: ≥300 GitHub stars, ≥5 community-contributed backend YAMLs, issues answered within 72 h.
- Ongoing: the backend health table has been updated within the last 7 days.

---

## 15. Definition of done (v0.1.0)

- `npx agent-bullpen doctor` lists healthy backends.
- From Claude Code with the mode ON, a typical "add tests for X" request is delegated, verified, and landed with Claude reading < 2k tokens of results.
- Fallback works when the first backend is rate-limited.
- `bullpen report` shows real orchestrator token numbers.
- The README results table comes from `evals/run-evals.ts` output, not from hand-entered numbers.
