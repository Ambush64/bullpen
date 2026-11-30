# Phase 4 Evals Harness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One command that runs 10 tasks twice (Claude alone, Claude with Bullpen), scores them and writes a table of measured tokens.

**Architecture:** A TypeScript harness under `evals/` copies a fixture repo into a temp directory per run, starts headless Claude (or a stand-in), reads that session's JSONL with the existing parser, scores with a script outside the workspace, appends `results.jsonl` and regenerates `table.md`.

**Tech Stack:** Node >= 20, TypeScript NodeNext ESM, vitest, `node:test` in the fixture, existing `yaml` and `zod`.

**Spec:** `docs/superpowers/specs/2026-11-30-phase4-evals-design.md`

## Global Constraints

- No new dependencies; the fixture repo has none.
- Windows, macOS and Linux: Node only, no shell scripts as harness code; paths may contain spaces.
- No test and no build step starts a real model. Tests set temp `BULLPEN_HOME` and `CLAUDE_CONFIG_DIR`; never read the real `~/.claude` or `~/.bullpen`.
- Real runs need `--real` and `--model`. Never bypass permission checks.
- Never read, print or store credentials or environment values in results.
- `evals/` stays out of the published package. `PLAN.md` contracts and `src/` behaviour do not change.
- Do not commit, push or install anything unless the user asks. Skip commit steps; leave work uncommitted.

## Review Focus

1. Headless Claude cannot log in or is denied tools: the run is recorded with its exit reason; with no usage the table says "no measured pairs", never 0% or 100% (Tasks 4, 5).
2. Temp and install paths containing spaces: shim, spawn and checks still work (Task 3).
3. Windows environment key `Path`: prepending the shim must not create a second `PATH` key (Task 3).
4. A model that edits or deletes the visible tests to get green: the hidden check still fails (Task 2).
5. `--resume` with a different model, worker or repeat count: refused, so unlike runs are not mixed (Task 6).

---

### Task 1: Scaffolding and task loading

**Files:**
- Create: `evals/tsconfig.json`, `evals/lib/paths.ts`, `evals/lib/tasks.ts`, `test/unit/evals-tasks.test.ts`
- Modify: `vitest.config.ts` (`include: ["test/**/*.test.ts"]`, so fixture `node:test` files are not collected), `.gitignore` and `eslint.config.js` (ignore `evals/dist/**`, `evals/results/**`), `package.json` scripts

**Interfaces (produces):**
- `projectRoot(): string`: walks up from the module to the `package.json` named `agentbullpen` (works from `evals/lib` and `evals/dist/evals/lib`).
- `interface EvalTask { id: string; class: TaskClass; verify: string; files: string[]; timeout_sec: number; request: string; dir: string }`
- `loadTasks(tasksDir: string, only?: string[]): Promise<EvalTask[]>`, sorted by id; directories starting with `_` are skipped.
- `buildPrompt(task, arm: "alone" | "bullpen", worker: string): string`

`evals/tsconfig.json` extends the root, sets `rootDir: ".."`, `outDir: "dist"`, includes `./**/*.ts` and excludes `dist`, `fixture-repo`, `tasks`. Scripts: `typecheck` also runs `tsc -p evals/tsconfig.json --noEmit`; `eval` is `tsc -p tsconfig.json && tsc -p evals/tsconfig.json && node evals/dist/evals/run-evals.js`.

- [ ] **Step 1: Write failing tests** (temp task directories):
  - `loads tasks sorted by id, skipping _ directories`
  - `rejects a task whose id differs from its directory` (error names the directory)
  - `rejects an unknown id in only` (error contains the id)
  - `gives both arms the same request, verify command and file list`; the alone prompt does not match `/bullpen/i`; the bullpen prompt equals the alone prompt plus: `Use the Bullpen skill: delegate this task with \`bullpen delegate --backend <worker>\`, read the report, and land it with \`bullpen land\` if it succeeded.`
- [ ] **Step 2:** `npx vitest run test/unit/evals-tasks.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement. `task.md` front matter is validated with zod; the body is `request`.
- [ ] **Step 4:** Same command passes; `npm run typecheck` exits 0.

### Task 2: Fixture repo, ten tasks, checks and reference solutions

**Files:**
- Create: `evals/fixture-repo/{package.json,.gitignore,src/*.js,test/*.test.js}`
- Create per task: `evals/tasks/<id>/{task.md,check.mjs}`, `solution/` (overlay), and where needed `files/` (overlay applied before the run) and `mutants/<name>/` (overlay)
- Create: `evals/tasks/_lib/check.mjs`, `test/unit/evals-checks.test.ts`

**Interfaces (produces):**
- `check.mjs` runs as `node <abs path>/check.mjs` with cwd = workspace; exit 0 pass, otherwise exit 1 with one reason on stderr. It never changes the workspace; mutant runs use a temp copy.
- `_lib/check.mjs` exports `fail(reason)`, `runTests(dir, files?)`, `importFrom(dir, relative)`, `copyWorkspace(dir)`, `overlay(from, to)`, `sourceFiles(dir)`.

Fixture: a zero-dependency order library. `package.json` has `"type": "module"`, `"test": "node --test"`; `.gitignore` has `.bullpen/` and `brief.md`. All amounts are integer cents. Modules, each with passing tests except where a task writes them:

| Module | Exports |
| --- | --- |
| `money.js` | `addCents(...n)`, `formatCents(c)` → `"$12.30"`, `splitCents(total, parts)` (remainder to the first parts) |
| `cart.js` | `createCart()`, `addItem(cart, sku, qty, unitCents)`, `removeItem(cart, sku)`, `subtotal(cart)`, `describeCart(cart)` |
| `discounts.js` | `percentOff(cents, pct)`, `buyXGetY(qty, unitCents, x, y)`, `bestDiscount(cart, rules)` |
| `tax.js` | `taxFor(cents, region)`, `TAX_RATES` |
| `shipping.js` | `shippingFor(weightGrams, region, subtotalCents)`, free over a threshold |
| `inventory.js` | `createInventory(stock)`, `reserve(inv, sku, qty)`, `release(inv, sku, qty)`, `available(inv, sku)` |
| `orders.js` | `createOrder(cart, region, rules)`, `orderTotal(order)`, `describeOrder(order)` |
| `receipt.js`, `report.js` | `renderReceipt(order)`, `salesReport(orders)` |
| `dates.js` | `addBusinessDays(isoDate, n, holidays)`, `deliveryEstimate(order, isoDate)` |
| `catalog.js`, `importer.js` | callback style: `loadCatalog(path, cb)`, `saveCatalog(path, items, cb)`, `findProduct(path, sku, cb)`, `importProducts(from, to, cb)` |

`cart.js`, `orders.js`, `receipt.js` and `report.js` format money inline with `toFixed(2)`. `cart.js`, `inventory.js` and `orders.js` each repeat the check that throws `quantity must be a positive integer`.

| Task id | Request | Check |
| --- | --- | --- |
| `bugfix-dates` | make the shipped failing tests pass (overlay: weekend and holiday defects in `dates.js`) | shipped plus hidden cases |
| `bugfix-split` | same (overlay: remainder lost in `splitCents`, and `orders.js` / `report.js` compensating wrongly) | shipped plus hidden cases |
| `docs-api` | documentation comment (`/** */`) on every export of `discounts`, `shipping`, `tax`, `inventory`, with `@param` per parameter | comments present, tests pass |
| `explore-money` | list in `ANSWER.md`, one path per line, every file under `src/` that formats money itself | set equals the four inline formatters plus `money.js` |
| `migration-promises` | convert `catalog.js` and `importer.js` to promises, update tests | hidden await tests; no `cb(` or `callback` under `src/` |
| `refactor-format` | replace inline formatting with `formatCents` | hidden output tests; `toFixed(2)` only in `money.js` |
| `refactor-validate` | move the quantity check to `src/validate.js` as `assertPositiveInt(qty)` | message appears only in `validate.js`; hidden error tests |
| `tests-discounts` | write `test/discounts.test.js` | passes on correct code, fails on each of 3 mutants |
| `tests-inventory` | write `test/inventory.test.js` | same, 3 mutants |
| `tests-shipping` | write `test/shipping.test.js` | same, 3 mutants |

Bugfix tasks need reading several files but change fewer than 100 lines; this departs from the spec's size guide because padding a bugfix would not make it more realistic.

- [ ] **Step 1: Write failing tests** in `test/unit/evals-checks.test.ts`, building each workspace as fixture + `files/`:
  - `fixture tests pass untouched`
  - `ships the three tests, two refactor, two bugfix, one migration, one docs and one explore task`
  - for each task: `check fails before the work` and `check passes with the reference solution`
  - `a bugfix check still fails when the visible tests are deleted`
  - `a refactor check still fails when the visible tests are emptied`
  - `a tests check rejects a test file that asserts nothing`
  - `checks leave the workspace unchanged`
- [ ] **Step 2:** `npx vitest run test/unit/evals-checks.test.ts`. Expected: FAIL, no fixture.
- [ ] **Step 3:** Write fixture, tasks, checks, solutions and mutants to the tables above.
- [ ] **Step 4:** Same command passes; `npm run lint` exits 0.

### Task 3: Run workspace

**Files:** Create `evals/lib/workspace.ts`, `test/unit/evals-workspace.test.ts`

**Interfaces:**
- Consumes: `EvalTask`, `projectRoot()`
- Produces:
  - `interface RunSpace { root: string; repo: string; bullpenHome: string; env: NodeJS.ProcessEnv }`
  - `prepareRun(task: EvalTask, arm, options: { fixtureDir: string; cliPath: string; tmpDir?: string; env?: NodeJS.ProcessEnv }): Promise<RunSpace>`
  - `armEnv(base: NodeJS.ProcessEnv, extra?: { shimDir: string; bullpenHome: string }): NodeJS.ProcessEnv`
  - `removeRun(space: RunSpace): Promise<void>`

`prepareRun` copies fixture then `files/`, runs `git init -b main`, sets a local user, commits. For `bullpen` it first runs `node <cli> init --claude --repo <repo>` and `mode on --repo <repo>`, so the skill is in the commit, and writes `bullpen` (`#!/bin/sh`, forward-slash quoted paths, mode 755) and `bullpen.cmd` into `<root>/shim`. `armEnv` removes `CLAUDECODE`, `CLAUDE_CODE_SESSION_ID`, `CLAUDE_CODE_ENTRYPOINT` and `CLAUDE_CODE_CHILD_SESSION`; it prepends the shim to the existing path key whatever its case. The alone arm gets no shim and no `BULLPEN_HOME` change beyond a temp one.

- [ ] **Step 1: Write failing tests** (compile the CLI in `beforeAll` with `node node_modules/typescript/bin/tsc -p tsconfig.json`; `tmpDir` contains a space):
  - `creates a committed repo with the task overlay` (`git status --porcelain` is empty)
  - `installs the skill only in the bullpen arm`
  - `the shim runs bullpen from a path with spaces` (spawn it, via `cmd.exe /c` on win32; output is the package version)
  - `removes the outer session variables`
  - `prepends to Path without adding a second key` (base `{ Path: "x" }` yields exactly one key matching `/^path$/i`, starting with the shim)
- [ ] **Step 2:** `npx vitest run test/unit/evals-workspace.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same command passes.

### Task 4: Run one arm

**Files:** Create `evals/lib/claude.ts`, `evals/lib/run.ts`, `test/helpers/standin-claude.mjs`, `test/e2e/evals-run.test.ts`

**Interfaces:**
- Consumes: `prepareRun`, `buildPrompt`, `runProcess` (`src/core/runner.ts`), `findSessionFile`, `readClaudeSessionUsage`, `weightedTokens`, `readLedger`, `latestPerRun`, `getRunState`
- Produces:
  - `claudeArgs(o: { sessionId: string; model?: string; maxBudgetUsd?: number }): string[]`
  - `resolveClaude(o: { real: boolean; claude?: string; env: NodeJS.ProcessEnv }): { command: string; prefix: string[] }`
  - `interface RunRecord { task: string; arm: "alone" | "bullpen"; repeat: number; passed: boolean; reason: string; exit: "ok" | "error" | "timeout"; usage: ClaudeUsage | null; tokens: number | null; cost_usd: number | null; wall_sec: number; bullpen: { delegated: boolean; landed: boolean; backend: string | null; worker_tokens: number; est_avoided: number } | null }`
  - `runArm(task, arm, options: RunOptions): Promise<RunRecord>` where `RunOptions { claude: { command: string; prefix: string[] }; worker: string; repeat: number; model?: string; maxBudgetUsd?: number; keep?: boolean; fixtureDir: string; cliPath: string; env?: NodeJS.ProcessEnv }`

`claudeArgs` returns, in order: `-p`, `--output-format json`, `--session-id`, `--permission-mode acceptEdits`, `--setting-sources project`, `--strict-mcp-config`, `--allowedTools` `Read,Edit,Write,Glob,Grep,Skill,Bash(npm test:*),Bash(node:*),Bash(git status:*),Bash(git diff:*),Bash(bullpen:*)`, `--disallowedTools` `Agent,Task,PowerShell,WebFetch,WebSearch`, then model and budget when given. The prompt goes on stdin. Both arms get identical arguments except the session id.

`resolveClaude`: without `real`, `claude` is required and must end in `.mjs` or `.js` (run with `process.execPath`). With `real`: `claude`, else `env.CLAUDE_CODE_EXECPATH`, else `"claude"`; a `.cmd` or `.bat` path is refused with a message asking for the executable.

`tokens` is `weightedTokens(usage)`, or null when the session file is missing or has no usage. `cost_usd` is `total_cost_usd` from stdout JSON when present. A spawn error or non-zero exit or `is_error` gives `exit: "error"`; its reason starts with the exit text, trimmed to 300 characters, and includes no environment values. The check runs in every case.

The stand-in reads the prompt on stdin, writes a session file with one usage line under `$CLAUDE_CONFIG_DIR/projects/p/<id>.jsonl`, and behaves by `STANDIN`: `solve` (copy the task's solution, found via `STANDIN_SOLUTION`), `delegate` (run the shimmed `bullpen delegate --backend fake` with a brief for `target.txt`, apply the solution, `bullpen land`), `nosession`, `fail`, `hang`.

- [ ] **Step 1: Write failing tests:**
  - `measures a passing run` (tokens equal the stand-in's usage, `passed` true, cost read)
  - `records delegation, landing and the ledger estimate for the bullpen arm`
  - `marks a bullpen run that did not delegate`
  - `records a run with no session file as unmeasured, not zero`
  - `records a failing executable with its reason`
  - `times out and still records the run` (task `timeout_sec: 2`)
  - `removes the temp directory unless keep`
  - `refuses a real executable without --real`; `uses CLAUDE_CODE_EXECPATH with --real`; `refuses a .cmd shim`
  - `passes identical flags to both arms and never a bypass flag` (no argument matches `/dangerously|bypass/i`)
- [ ] **Step 2:** `npx vitest run test/e2e/evals-run.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same command passes.

### Task 5: Results and table

**Files:** Create `evals/lib/results.ts`, `evals/lib/table.ts`, `test/unit/evals-table.test.ts`

**Interfaces:**
- Consumes: `RunRecord`
- Produces:
  - `interface RunMeta { model: string; worker: string; repeat: number; real: boolean; started: string }`
  - `openResults(dir: string, meta: RunMeta, resume: boolean): Promise<{ meta: RunMeta; records: RunRecord[]; append(r: RunRecord): Promise<void> }>` using `meta.json` and `results.jsonl`
  - `renderTable(meta: RunMeta, records: RunRecord[]): string`

Each task row shows, per arm, passes, tokens and wall time, and for the Bullpen arm delegated, landed and worker. Savings = `1 - bullpenTokens / aloneTokens`, printed as a whole percent (negative allowed). Per task use medians over measured repeats. Totals are sums of per-task medians, shown twice: pairs where both arms passed, and all measured pairs. Pass rate counts all records. Calibration = sum of alone tokens / sum of `est_avoided` over landed pairs, `n/a` when the divisor is 0. A stand-in run prints `STAND-IN RUN: not a measurement` first. Header lists model, worker, repeat and date; footer says weighted tokens are input + output + cache creation + cache read / 10, and that few repeats are noisy.

- [ ] **Step 1: Write failing tests:**
  - `shows savings per task and in total` (alone 1000, bullpen 600 → `40%`)
  - `shows negative savings`
  - `excludes a failed pair from the passed total but not the measured total`
  - `says no measured pairs when nothing was measured` (output matches `/no measured pairs/i`, no `%` in totals)
  - `uses the median over repeats`
  - `labels a stand-in run`
  - `appends and reloads results, tolerating a half-written last line`
  - `refuses resume when model, worker, repeat or real differ`
  - `refuses to start in a directory that already has results`
- [ ] **Step 2:** `npx vitest run test/unit/evals-table.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same command passes.

### Task 6: Command line and documentation

**Files:** Create `evals/run-evals.ts`, `evals/README.md`, `test/e2e/evals-cli.test.ts`; modify `README.md`, `ROADMAP.md`

**Interfaces:**
- Consumes: everything above
- Produces: `main(argv: string[], env?: NodeJS.ProcessEnv): Promise<number>`; options `--real`, `--claude <path>`, `--model <name>`, `--worker <backend>` (default `auto`), `--tasks <ids>`, `--repeat <n>`, `--out <dir>` (default `evals/results/<stamp>`), `--resume <dir>`, `--keep`, `--max-budget-usd <n>`

Order: for task index `i` and repeat `r`, alone runs first when `i + r` is even, else bullpen first. A record already present for (task, arm, repeat) is skipped. After each run, append and rewrite `table.md`, and print one line. `--real` prints the number of Claude sessions it is about to start.

- [ ] **Step 1: Write failing tests** (stand-in, two tasks):
  - `runs both arms and writes results and table` (4 records, exit 0)
  - `alternates which arm goes first`
  - `resumes without repeating finished runs`
  - `refuses --resume with a different worker` (exit 1)
  - `requires --model with --real` (exit 1, no process started)
  - `rejects a non-positive --repeat`
- [ ] **Step 2:** `npx vitest run test/e2e/evals-cli.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement; document in `evals/README.md` the options, quota cost, the `node` permission risk, the pilot command `npm run eval -- --real --model <name> --tasks tests-shipping --worker <backend>`, and everything the spec lists as unverified.
- [ ] **Step 4:** `npm run build && npm run typecheck && npm run lint && npm test` all pass.
- [ ] **Step 5:** `npm run eval -- --claude test/helpers/standin-claude.mjs --tasks tests-shipping` writes a table labelled as a stand-in run.
- [ ] **Step 6:** `npm pack --dry-run` lists nothing under `evals/`.
- [ ] **Step 7:** Update ROADMAP: harness built; pilot and full batch not run.

No real pilot is part of this plan; it needs the user's approval.
