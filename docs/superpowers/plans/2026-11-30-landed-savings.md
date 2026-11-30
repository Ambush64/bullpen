# Landed-Only Savings Implementation Plan

**Goal:** Count avoided tokens only for landed runs.

**Spec:** `docs/superpowers/specs/2026-11-30-landed-savings-design.md`

**Execution:** inline in one session, test first, no commits unless asked.

## Task 1: Behaviour

**Files:** `src/core/ledger.ts`, `src/commands/land.ts`, `src/commands/report.ts`,
`test/unit/ledger.test.ts`, `test/unit/report-command.test.ts`,
`test/e2e/landed-savings.test.ts`

- `appendLedger` writes `est_orchestrator_tokens_avoided: 0`.
- `appendLanded(report: Report): Promise<LedgerLine | undefined>` appends the
  run's latest line with the estimate; nothing for an unknown or already
  credited run.
- `land` calls it after the git merge and warns on failure.
- `buildReport` zeroes avoided tokens on non-success lines.

Steps: write failing tests for every case in the spec's Tests section, watch
them fail, implement, run `npm test`.

## Task 2: Docs

`PLAN.md` §4.4, `README.md`, `ROADMAP.md`, `skills/bullpen/SKILL.md`, report
footer. Then build, typecheck, lint, tests.
