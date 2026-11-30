---
description: Toggle Bullpen mode, check status, or delegate a bounded task
argument-hint: on|off|status|<task>
---

Handle `$ARGUMENTS`:

- If it is `on`, `off`, or `status`, run `bullpen mode $ARGUMENTS` and report the result.
- If it is `report`, run `bullpen report` and summarize runs, success rate and
  the estimated savings. Mention that avoided/net-saved numbers are estimates and only landed runs
  are credited.
- If it is empty, run `bullpen mode status`.
- Otherwise, use the Bullpen skill (`skills/bullpen/SKILL.md`):
  1. Run `bullpen mark` so brief and review tokens are measured.
  2. Write a self-contained `brief.md` with `files`, `verify`, `timeout_sec`,
     `privacy` and `max_cost_usd`.
  3. Run `bullpen delegate --brief brief.md` (the router picks a backend).
  4. Read only `.bullpen/runs/<run-id>/report.json`.
  5. Land only a `success` run with `bullpen land <run-id>`; otherwise inspect,
     discard it, then mark again and retry once with a refined brief. Always
     land or discard before the next `mark`.

Do not include secrets, API keys, tokens or `.env` contents in a brief.
