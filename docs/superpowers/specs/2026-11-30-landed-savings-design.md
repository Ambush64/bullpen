# Count avoided tokens for landed runs only

Date: 2026-11-30
Status: approved 2026-11-30

## Intent

`bullpen report` credits every run with avoided tokens when `delegate`
finishes, including failed and discarded runs, so savings are overstated. Only
accepted work should count.

## Approaches

| Approach | Trade-off | Decision |
| --- | --- | --- |
| Count at `land` | Only accepted work counts; an unlanded run shows no savings yet. | **Chosen** |
| Count successful runs, reset at `discard` | Shows savings sooner but includes unaccepted work. | Rejected |
| Filter only in `report` | The ledger cannot tell a run was discarded. | Rejected |

## Behaviour

| Command | Ledger |
| --- | --- |
| `delegate` | `est_orchestrator_tokens_avoided` is `0`; `net_saved_est` is `-(brief + review)`. |
| `land` | Appends a newer line with the estimate from the run's `report.json` and `net_saved_est` recomputed. Applies with or without `bullpen mark`. |
| `discard` | Adds nothing to avoided. A run discarded after landing keeps its value, since the work stays merged. |

- The estimate formula (`PLAN.md` §8.3) and the line schema do not change.
- The new line keeps the original `ts`, review tokens and `measurement`.
- A repeat `land` appends nothing for avoided tokens.
- A branch merged by hand counts once `land` is run on it.
- A run with no file changes (for example `explore`) counts when landed.
- A ledger problem prints a warning and never fails `land`. A run missing from
  the ledger is left alone.

## Old ledger lines

`report` treats avoided tokens as `0` on lines whose status is not `success`.
Successful runs recorded before this change keep their credit, landed or not,
because the ledger cannot tell them apart.

## Docs

`PLAN.md` §4.4 gets one sentence; update `README.md`, `ROADMAP.md`, the skill
(land accepted runs, or they show no savings) and the report footer text.

## Not in this change

Calibrating the estimate (Phase 4).

## Tests

Temp repo and `BULLPEN_HOME`, fake backend: delegate records zero; land adds
the estimate with and without a mark; repeat land; discard; discard after land;
failed land; ledger problem during land; report on old failed lines.
