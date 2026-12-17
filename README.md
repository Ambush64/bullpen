# Bullpen

**Status: prealpha (Phase 3 code complete; real Codex and plugin validation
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
backend for non-Claude orchestrators. `bullpen mark` measures the brief and
review tokens of a live Claude Code session.

## Status and roadmap

**Done:** Phase 0 backend verification, Phase 1 MVP, Phase 2 router/fallback/
doctor/parallel/ACP/mode, and Phase 3 code: session parser, report, repo-local
init, plugin manifests, an optional `claude` backend and brief/review token
capture. Build, lint, typecheck and tests pass.

**Next:** real Codex/plugin validation and output-shape checks for the
unverified backends.

See [`ROADMAP.md`](ROADMAP.md) for the detailed what-is-done / what-is-left
handoff, backend matrix, known deviations and agent quick-start.

## Install as a Claude plugin

The default branch is a plugin marketplace, so it installs straight from
GitHub. In Claude Code:

```
/plugin marketplace add Ambush64/bullpen
/plugin install bullpen@bullpen
```

In the Claude desktop app: Plugins, Add marketplace, enter `Ambush64/bullpen`,
then add and enable the `bullpen` plugin. The plugin holds only instructions;
it still needs the `bullpen` program and a worker (see below). When you
delegate, your request is passed to another AI model, run by the provider of the
worker you choose (see [`plugin/README.md`](plugin/README.md)).

## The `directory` branch

The `directory` branch is not a development branch. It holds only the files
of [`plugin/`](plugin/), at the branch root, and exists so the Claude plugin
directory can validate a folder with nothing else in it (no hooks, no
`package.json`, no scripts). Do not commit to it by hand; edit `plugin/` on
`phase3` and regenerate it:

```bash
git subtree split --prefix=plugin -b directory
git push --force origin directory
```

## Install from source

```bash
git clone <your-fork-url> bullpen
cd bullpen
npm install
npm run build
npm link          # puts `bullpen` on your PATH, from this folder
bullpen doctor
```

Node >= 20 is required. Then, once in each project where you want it:

```bash
cd your-project
bullpen init --claude   # or --codex, --opencode
```

The link points at this folder: after pulling changes run `npm run build`, and
`init --claude --force` to refresh a project's copy of the skill. Remove the link
with `npm rm -g agentbullpen`.

## Usage

```bash
bullpen doctor                 # detect, auth smoke test, cooldown state (10 min cache)
bullpen doctor --quiet         # one line, or only problems
bullpen backends

# one command, no brief file; lands the result if it is clean:
bullpen run --class tests --files test/a.test.js --verify "npm test" --goal "Write tests for src/a.js."
# the same task without landing, and in the background:
bullpen delegate --class tests --files test/a.test.js --verify "npm test" --goal "..." --background
bullpen wait <run-id>          # --land to land it if clean; exit 2 while running
bullpen suggest --file task.md # is this worth delegating?
bullpen revise <run-id> --feedback "..." # send your review back to the worker
# --review gives a test task a second worker pass (off by default, slow)
bullpen mark                   # before writing a brief: measure its tokens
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

## When to delegate

Ask before spending quota:

```bash
bullpen suggest "Write tests for src/shipping.js in test/shipping.test.js"
bullpen suggest --file task.md
```

It answers **delegate** (with the command to run and a note on workers),
**do it yourself** or **unsure**, and says why. It uses local rules and calls no model:

- security-sensitive and design work stays with you;
- five or more files, or 400 or more lines, to read: delegate;
- otherwise about 100 changed lines or more: delegate. Tests are estimated at 5
  lines per source line; docs, refactors and migrations at half. A number such
  as "about 200 lines" in the text wins;
- when it cannot size the task it says unsure. Name the files, or pass
  `--files` and `--class`.

It is a rough estimate: it matches words, so a task that merely mentions a login
is kept, and a hard task in few lines looks small. Delegating has a fixed cost
(about 14,000 to 18,000 weighted tokens in our passing runs, growing little with
task size), which is where the limits come from.

Measured on Windows with Claude Haiku at low effort, writing tests, with a free
Kilo worker. Each Bullpen figure is a single run.

| Task | Claude alone | With Bullpen | Saved |
| --- | --- | --- | --- |
| tests for an 8-line module (about 40 to 80 lines) | 19,627 | 22,630, failed the check | none (15% more) |
| tests for one module (about 100 to 160 lines) | 19,584 and 30,861 | 13,696 | 30% to 56% |
| tests for three modules (about 340 to 390 lines) | 44,738 and 47,550 | 17,710 | 60% to 63% |

**The worker model matters most.** The table above used Kilo's free automatic
model. Later runs (Haiku, against the same Claude-alone results; DeepSeek twice
per task, the review setup once):

| Setup | 8-line module | Three modules |
| --- | --- | --- |
| OpenCode, DeepSeek v4.1 Flash (free), one command | 2 of 2 passed, 13,928 and 14,088 (28% to 29% less) | 2 of 2 passed, 14,053 and 23,936 (46% to 70% less) |
| Kilo free model, Claude reviews before landing | failed, 27,526 (40% more) | passed, 33,854 (24% to 29% less) |

- **Claude Sonnet**, low effort, three modules, one run each: alone 44,657
  tokens, $0.22, 75s; with DeepSeek 22,429 tokens, $0.085, 215s (50% fewer
  tokens, 61% lower cost). Both passed. The Bullpen run started on an empty
  prompt cache (about 9,000 tokens), and Claude alone lost one large command to
  a permission refusal of the eval harness and wrote that content again, so each
  side carries some waste.
- The 23,936 run started on an empty prompt cache, which accounts for roughly
  9,000 of its tokens.
- Run without Claude, DeepSeek passed both tasks (the 8-line one twice) and
  MiMo v2.6 Flash passed the 8-line one; Kilo's Nemotron 3 Ultra failed it.
- Claude reviewing the work roughly doubled its tokens on the three-module task,
  did not find the missed bug, and chose to fix small points itself instead of
  using `bullpen revise`, so `revise` has not been run with a real worker.
- Leave `--backend` out: the automatic chain for tests tries OpenCode first.
- In the runs above, OpenCode worker tokens were character estimates and far too
  low. Bullpen now reads the real counts from OpenCode's events (one run: 9,371).
  The "avoided" figure in `bullpen report` is still a formula, not a measurement.

- Only one task under about 100 lines has been measured, once. Its Bullpen run
  went first and paid to fill an empty prompt cache (roughly 9,000 tokens more
  than the other run paid), so the token difference alone does not settle the
  lower limit.
- Opus, higher efforts and other task types are untested.
- Claude alone varied by more than half between runs of the same small task.

### Real project trials (Claude Sonnet, low effort)

Two tasks on a copy of Bullpen itself, two runs each: tests for `src/core/verify.ts`
(a hidden check runs the tests against five seeded bugs) and a refactor that
moves five functions out of `src/commands/delegate.ts` (checked by type check and
tests). Claude tokens, weighted as above; every run passed unless noted.

| Worker | Test-writing | Refactor |
| --- | --- | --- |
| Claude alone | 31,284 and 31,545 | 46,565 and 54,947 |
| GLM flash (OpenCode, OpenRouter) | 28,366 and 15,483 (9% to 51% fewer) | 24,493 and 15,762 (47% to 71% fewer) |
| Kilo free model | 48,085 and 13,344 | 47,856 (the other run was invalid) |

GLM flash cost $0.05 to $0.09 a run against $0.15 to $0.21 alone, but took 5 to
12 minutes against 1 to 2. Before this, delegation failed outright in every run
because the free OpenCode quota was spent and Kilo's default model was an
OpenAI one with no credit; Claude then did the work itself and Bullpen cost
more. Two lessons: give Kilo `--model kilo/kilo-auto/free`, and expect a free
quota to run out.

Workers run without Claude on the same two tasks (a pass means the hidden check):

| Worker | Refactor | Test-writing |
| --- | --- | --- |
| GLM flash (OpenRouter) | passed, 296s | passed, 495s |
| flint-40b-free (OpenCode) | passed, 775s | not finished in 15 min |
| seaglass-alpha-free (OpenCode) | passed, 757s | not finished in 15 min |
| aider, free DeepSeek (TokenRouter) | passed, 896s | failed: its tests fail on the real code |
| nemotron-3.5-lightning-free | failed: changed nothing | failed |
| beam-free | model unavailable | model unavailable |

These are one or two runs each. `bullpen suggest` names these as suggestions.
- Worker tokens are not counted above (46,000 to 173,000 on the free model).
- Bullpen took about 2.5 to 8 times longer.
- A passing verify command does not prove quality. Two Bullpen runs passed
  `npm test` but their tests missed a seeded bug: a three-module run, and the
  8-line module run, which came after the worker was told to test every limit and
  error condition. Claude alone passed all of its runs. The table above was
  measured without the second worker pass that test tasks now get.
- With the second pass (one run each): the three-module task passed with 29,094
  tokens in 901s; the 8-line task used 13,954 tokens in 321s and missed the same
  bug again. So the pass has not been shown to improve quality, and it made runs
  much slower (worker tokens 87,000 and 248,000). The three-module run outlasted
  Claude's 10 minute command limit, which cost two extra turns. The 13,954
  figure, on a warm cache, is below Claude alone: the earlier 15% excess on that
  task came mostly from the empty cache.
- The first version of the skill used 82% more tokens than Claude alone on a
  small task: it wrote a brief file and took eight turns instead of three.

## Measuring orchestrator tokens

`bullpen report` labels every avoided/net-saved number as an estimate. Only
landed runs are credited with avoided tokens: `delegate` records 0 and `land`
adds the estimate. Successful runs recorded before this rule keep their credit.
The
`brief` and `review` costs can be measured from a Claude Code session:

1. `bullpen mark` before writing the brief.
2. `bullpen delegate` charges the session usage since the mark to `brief`.
3. `bullpen land` or `discard` charges the usage since then to `review` and
   appends a newer ledger line for the run.

The count is `input + output + cache_creation + cache_read / 10`. The session is
found from `CLAUDE_CODE_SESSION_ID`; otherwise pass `--session <jsonl>` to all
four commands. Without a mark, or from Codex and OpenCode, a run stays
`estimate`.

Limits: all session usage from `mark` to `delegate`, and from the end of
`delegate` to `land`/`discard`, is counted, including unrelated work; land or
discard a run before the next `mark` or its review goes uncounted; a rejected
brief's share of a parallel batch is not recorded; subagent usage is not read; a run never landed or discarded keeps `review: 0`. Session
detection has been checked only in the Claude desktop app.

## Evals

`evals/` runs 12 tasks by Claude alone and through Bullpen and tables the
measured tokens. The few real runs so far are summarised under
"When to delegate". See [evals/README.md](evals/README.md).

## Briefs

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

**A worktree is not a sandbox.** The worker is another agent running with your
permissions, usually with edits and commands auto-approved. It can read and
write elsewhere on your machine and use the network. "Do not push or add
dependencies" is an instruction in its prompt, not something Bullpen enforces.
Use it on code and machines where that is acceptable.

**Free workers may train on your code**, and the default routing includes them.
`--private` (or `privacy: private` in a brief) skips every backend not marked
`trains_on_data: no`, and refuses a `--model` the backend does not list.

What Bullpen does:

- Runs each task in its own git worktree and does not edit your working tree
  during `delegate`. It adds `.bullpen/` to the repository's local
  `.git/info/exclude`.
- Compares everything a run changed, including the worker's own commits, with
  the brief's file list, and reports anything outside it as a risk.
- Rejects a run that changed nothing (reviews excepted) or left its branch.
- Refuses to land during a merge, rebase, cherry-pick or revert, or onto
  another branch than the run started from unless you pass `--onto-current`.
- Kills the whole process group when a run times out.
- Removes `*_KEY`, `*_TOKEN` and `*_SECRET` from the worker's environment. Other
  secrets, such as `*_PASSWORD` or `DATABASE_URL`, are passed on.
- Rejects briefs without `files` or `verify`, with `.env` paths or with obvious
  secrets.
- Never pushes or adds remotes itself.

If your branch has moved since a run started, landing first merges into a
throwaway worktree and runs verify there; a failure or conflict leaves your tree
untouched. `run` and `--if-clean` leave a run for you when the worker reports
risks or gives no risk list. A worker that writes "none" is taken at its word,
apart from the file list check, and a weak verify command proves little.

See `ROADMAP.md` for the full handoff/roadmap and `docs/backendfindings.md` for
the verified backend flags.
