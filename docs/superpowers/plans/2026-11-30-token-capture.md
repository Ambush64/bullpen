# Brief and Review Token Capture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record the orchestrator's real brief and review tokens in the Bullpen ledger.

**Architecture:** `bullpen mark` stores a per-session "counted so far" number under `BULLPEN_HOME`. `delegate`, `land` and `discard` read the session JSONL again, charge the difference to brief or review, and move the number forward. Review tokens are added by appending a newer ledger line for the same run.

**Tech Stack:** TypeScript (NodeNext ESM), zod, commander, vitest. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-11-30-token-capture-design.md`

## Global Constraints

- Node >= 20; no new dependencies.
- Token count is `input + output + cache_creation + round(cache_read / 10)`.
- Measurement never fails `delegate`, `land` or `discard`; problems print `bullpen: warning: …` to stderr.
- The ledger line schema does not change.
- State lives in `<BULLPEN_HOME>/sessions/<id>.json`, updated under `withLock("session-<id>", …)`; `<id>` is the session file name without `.jsonl`.
- Tests use temp session files, a temp `BULLPEN_HOME` and a temp `CLAUDE_CONFIG_DIR`; never the real `~/.claude`.
- Do not commit, push or branch unless the user asks (this replaces the usual per-task commit step).

## Review Focus

1. Session file now reports less than was counted (replaced or truncated): review is `0`, never negative (Task 2).
2. Corrupt session state file: `delegate` still succeeds and the line stays `estimate` (Task 4).
3. Parallel batch with one rejected brief: the others are measured; all rejected leaves the mark pending (Task 4).
4. `mark` run twice before `delegate`: counting restarts at the second mark (Task 2).
5. Malformed ledger line at `land` time: the run still lands, with a warning (Task 4).

---

### Task 1: Session location and token count

**Files:**
- Create: `src/core/measure/session-file.ts`
- Modify: `src/core/measure/claude-session.ts`
- Test: `test/unit/session-file.test.ts`, `test/unit/claude-session.test.ts`

**Interfaces:**
- Consumes: `ClaudeUsage`.
- Produces:
  - `weightedTokens(usage: ClaudeUsage): number` in `claude-session.ts`
  - `sessionId(session?: string, env?: NodeJS.ProcessEnv): string | undefined` — basename of `session` without `.jsonl`, else `env.CLAUDE_CODE_SESSION_ID`
  - `findSessionFile(session?: string, env?: NodeJS.ProcessEnv): Promise<string | undefined>` — absolute path; throws `session file not found: <path>` for a missing explicit path

- [ ] **Step 1: Write the failing tests**

```ts
expect(weightedTokens({ input: 10, output: 20, cache_creation: 30, cache_read: 1005,
  total: 1065, blocks: 1 })).toBe(161);

// env = { CLAUDE_CONFIG_DIR: dir, CLAUDE_CODE_SESSION_ID: "abc" }
// file at <dir>/projects/some-project/abc.jsonl
expect(await findSessionFile(undefined, env)).toBe(file);
expect(await findSessionFile(file, {})).toBe(file);
expect(await findSessionFile(undefined, { CLAUDE_CONFIG_DIR: dir })).toBeUndefined();
expect(await findSessionFile(undefined, { ...env, CLAUDE_CODE_SESSION_ID: "nope" })).toBeUndefined();
await expect(findSessionFile(path.join(dir, "missing.jsonl"), {})).rejects.toThrow("session file not found");
expect(sessionId(file, {})).toBe("abc");
expect(sessionId(undefined, env)).toBe("abc");
expect(sessionId(undefined, {})).toBeUndefined();
```

A missing `projects` directory returns `undefined`.

- [ ] **Step 2:** Run `npx vitest run test/unit/session-file.test.ts test/unit/claude-session.test.ts`. Expected: FAIL, missing exports.
- [ ] **Step 3: Implement the three functions.** The config directory is `env.CLAUDE_CONFIG_DIR`, else `os.homedir()/.claude`; check `<id>.jsonl` in each child of `projects/`.
- [ ] **Step 4:** Rerun. Expected: PASS.

### Task 2: Session state and capture

**Files:**
- Create: `src/core/measure/capture.ts`
- Test: `test/unit/capture.test.ts`

**Interfaces:**
- Consumes: Task 1, `readClaudeSessionUsage`, `withLock`, `bullpenHome`.
- Produces:
  - `interface SessionState { file: string; counted: number; brief_pending: boolean; awaiting: string[] }` (zod validated)
  - `markSession(session?: string): Promise<{ id: string; tokens: number } | undefined>` — throws only for a missing explicit path
  - `claimBrief(session: string | undefined, count: number): Promise<BriefClaim | undefined>`
  - `interface BriefClaim { shares: number[]; finish(runIds: string[]): Promise<void> }`
  - `captureReview(runId: string, session: string | undefined, record: (tokens: number) => Promise<void>): Promise<void>`

Behaviour:
- `markSession` sets `counted` to the current weighted total and `brief_pending: true`, keeping `awaiting`.
- `claimBrief` returns `undefined` without state or a pending mark. Otherwise it computes `max(0, now - counted)`, clears `brief_pending` and moves `counted` at once, so a concurrent `delegate` cannot take it too.
- `finish(ids)` with ids moves `counted` to the current total and appends them to `awaiting`. `finish([])` restores the earlier `counted` and `brief_pending: true`.
- `captureReview` does nothing unless `runId` is awaiting. It calls `record` first and updates state only if that succeeds.
- Only `markSession` looks for the session file; the others use `state.file`, found by `sessionId`.

- [ ] **Step 1: Write the failing tests.** Helper `addMessage(file, id, output)` appends one usage line.

| Test | Assertions |
| --- | --- |
| brief is usage since the mark | mark, add 500 → `claimBrief(file, 1)` has `shares` `[500]` |
| parallel split | add 10 after mark, count 3 → `[4, 3, 3]` |
| no mark | `claimBrief` is `undefined` |
| mark consumed | second claim after `finish(["a"])` is `undefined` |
| released claim | `finish([])`, then claim again → same shares |
| second mark restarts (RF4) | mark, add 100, mark, add 7 → `[7]` |
| review counted once | after `finish(["a","b"])`: add 40, review `a` records 40; add 5, review `b` records 5; review `a` again records nothing |
| work during delegate ignored | add 100 between claim and `finish`; add 3 → review records 3 |
| failed record retries | `record` throws → next `captureReview` records the same tokens |
| shrunk session (RF1) | rewrite file with less usage → review records 0 |
| bad inputs | `markSession()` with no env id → `undefined`; deleted session file → `claimBrief` resolves `undefined` and warns |

- [ ] **Step 2:** Run `npx vitest run test/unit/capture.test.ts`. Expected: FAIL, module missing.
- [ ] **Step 3: Implement `capture.ts`.** `claimBrief`, `finish` and `captureReview` catch their own errors and warn.
- [ ] **Step 4:** Rerun. Expected: PASS.

### Task 3: Ledger review lines and report

**Files:**
- Modify: `src/core/ledger.ts`, `src/commands/report.ts`
- Test: `test/unit/ledger.test.ts`, `test/unit/report-command.test.ts`

**Interfaces:**
- Produces:
  - `latestPerRun(lines: LedgerLine[]): LedgerLine[]` — last line per `run_id`
  - `appendReview(runId: string, reviewTokens: number): Promise<LedgerLine | undefined>`

- [ ] **Step 1: Write the failing tests**

```ts
await appendLedger(makeReport(), { repo: "/tmp/repo", class: "tests", briefTokens: 200,
  now: new Date("2026-01-01T00:00:00.000Z") });
const updated = await appendReview("2026-01-01T00-00-00Z-abcd", 300);
expect(updated?.orchestrator_tokens_spent).toEqual({ brief: 200, review: 300 });
expect(updated?.net_saved_est).toBe(200);
expect(updated?.ts).toBe("2026-01-01T00:00:00.000Z");
expect(await readLedger()).toHaveLength(2);
expect(latestPerRun(await readLedger())).toEqual([updated]);
expect(await appendReview("unknown", 1)).toBeUndefined();
```

In the report test: two lines sharing a `run_id` give `runs` 1 and the second line's `orchestrator_tokens` and `net_saved_est`.

- [ ] **Step 2:** Run both test files. Expected: FAIL.
- [ ] **Step 3: Implement both functions; `buildReport` filters `latestPerRun(lines)`.**
- [ ] **Step 4:** Rerun. Expected: PASS.

### Task 4: Wire the commands

**Files:**
- Modify: `src/commands/delegate.ts`, `src/commands/land.ts`, `src/commands/discard.ts`, `src/cli.ts`
- Create: `src/commands/mark.ts`
- Test: `test/e2e/token-capture.test.ts`

**Interfaces:**
- Consumes: Tasks 2 and 3.
- Produces:
  - `session?: string` on `DelegateOptions`, `DelegateManyOptions`, `LandOptions`, `DiscardOptions`
  - `mark(options: { session?: string }): Promise<string>` returning `marked session <id>; brief tokens are counted from here` or `no Claude session found; this run will be labelled estimate`
  - CLI `bullpen mark [--session <jsonl>]`, and `--session <jsonl>` on `delegate`, `land`, `discard`

`delegate` and `delegateMany` claim once per call, pass `shares[index]` as `briefTokens` to `appendLedger`, and call `finish` with the run ids that produced a report. `land` and `discard` call `captureReview(runId, session, …appendReview)` after the git action succeeds.

- [ ] **Step 1: Write the failing tests** with the `fake` backend and the `delegate.test.ts` setup.

| Test | Assertions |
| --- | --- |
| mark → delegate → land | line `session-jsonl`, brief = added tokens; after more usage and `land`, last line has that review |
| discard | same for `discard`; a second `discard` adds no ledger line |
| no mark | one line, `estimate`; `land` adds none |
| failed land | `failed_verify` run: `land` rejects; a later `discard` records the review |
| rejected brief | `delegate` rejects; the next one gets the brief tokens |
| partial batch (RF3) | two briefs, one rejected → the good run gets `shares[1]` or `shares[0]` by position; all rejected → mark still pending |
| corrupt state (RF2) | state file `{` → run `success`, line `estimate` |
| bad ledger (RF5) | append `nope` to ledger → `land` resolves with `merged: true` |
| mark messages | both strings above |

- [ ] **Step 2:** Run `npx vitest run test/e2e/token-capture.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement the wiring.**
- [ ] **Step 4:** Rerun, then `npm test`. Expected: all pass.

### Task 5: Docs and final check

**Files:**
- Modify: `skills/bullpen/SKILL.md` (stays under 200 lines), `commands/bullpen.md`, `README.md`, `ROADMAP.md`, `PLAN.md`

- [ ] **Step 1:** In `SKILL.md` and `commands/bullpen.md`, add "run `bullpen mark` before writing the brief; land or discard before the next mark". Replace the outdated "Phase 2 limits" ledger bullet.
- [ ] **Step 2:** Add to `PLAN.md` §4.4: "`land` and `discard` may append a newer line for a `run_id` with the review tokens; readers keep the last line per run."
- [ ] **Step 3:** Update README and ROADMAP status, command list, test counts, known limits from the spec, and the parser overcount fix.
- [ ] **Step 4:** Run `npm run build`, `npm run lint`, `npm run typecheck`, `npm test`. Expected: all pass.
- [ ] **Step 5:** Smoke run the built CLI in a temp repo with a temp `BULLPEN_HOME`: `mark`, `delegate --backend fake`, `land`, `report --json`, using the live session file. Expected: `measurement` is `session-jsonl` with non-zero `orchestrator_tokens`.
