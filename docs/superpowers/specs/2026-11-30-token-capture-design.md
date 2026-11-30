# Automatic brief and review token capture

Date: 2026-11-30
Status: approved 2026-11-30

## Intent

`bullpen report` should show what the orchestrator really spent writing briefs
and reviewing results, so net savings stop being estimate-only. This is the
open half of Phase 3 (`PLAN.md` §8.1).

## Approaches

| Approach | Trade-off | Decision |
| --- | --- | --- |
| `bullpen mark` before the brief | One extra step; a skipped mark leaves the run `estimate`. Matches `PLAN.md` §8.1. | **Chosen** |
| Scan the transcript for brief/report tool calls | No extra step, but depends on tool names and file layout. | Rejected |
| Hook places the mark | Needs manual setup in every repo. | Left out for now |

## Behaviour

| Command | Measurement |
| --- | --- |
| `bullpen mark` | Remembers how much the session has used so far and that a brief is being written. |
| `bullpen delegate` | If a mark is pending: `brief` = usage since the mark, read when the command starts. When it finishes, remembers the usage again and which runs await review. |
| `bullpen land` / `discard` | If the run awaits review: `review` = usage since the last remembered point, which then moves forward. |

- **Token count:** `input + output + cache_creation + round(cache_read / 10)`.
- **Parallel runs:** `brief` is split evenly by number of briefs; the first run
  gets the remainder.
- **No double counting:** there is one remembered point per session, and each
  run's review is counted once. A second `land` or `discard` adds nothing.
- **Ledger:** `land`/`discard` append a copy of the run's line with `review` and
  `net_saved_est` updated and the original `ts`. Readers keep the last line per
  `run_id`. The line schema does not change. `PLAN.md` §4.4 gets one sentence
  saying this.

## Finding the session

1. `--session <jsonl>` on `mark`, `delegate`, `land` and `discard`.
2. Otherwise `CLAUDE_CODE_SESSION_ID`, matched to
   `<CLAUDE_CONFIG_DIR or ~/.claude>/projects/*/<id>.jsonl`.

The remembered point is stored in `<BULLPEN_HOME>/sessions/<id>.json`, where
`<id>` is the session file name, and is updated under the existing file lock.

## Failure handling

- Measurement never fails `delegate`, `land` or `discard`. Problems print a
  warning and the run stays as it was (`estimate` if the brief was not measured).
- `mark` with no session found says the run will be `estimate` and exits 0, so
  the skill still works from Codex and OpenCode. A `--session` path that does not
  exist is an error.
- `delegate` rejecting a brief leaves the mark pending.
- A failed `land` (not successful, merge conflict) leaves the run awaiting review.

## Known limits

- Everything the session does between two points is counted, including unrelated
  work. Land or discard a run before marking the next one, or its review goes
  uncounted.
- Subagent transcripts are not read.
- A run with a measured brief that is never landed or discarded keeps
  `review: 0`.
- `CLAUDE_CODE_SESSION_ID` and the timing of session writes were checked only in
  the Claude desktop app. Usage written late is counted at the next point.

## Docs

Add the `mark` step to `skills/bullpen/SKILL.md` and `commands/bullpen.md`;
update `README.md`, `ROADMAP.md` and `PLAN.md` §4.4.

## Not in this change

- The avoided-token estimate still counts failed and discarded runs, which
  overstates savings. Worth a separate decision.
- No change to the estimate formula (calibration is Phase 4).

## Tests

Temp session files and a temp `BULLPEN_HOME`; never the real `~/.claude`. Cover:
session discovery, each command with and without a mark, parallel split, repeat
`land`/`discard`, unreadable session, and report keeping the last line per run.
