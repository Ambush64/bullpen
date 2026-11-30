---
description: Toggle Bullpen mode, check status, or delegate a bounded task
argument-hint: on|off|status|<task>
---

Handle `$ARGUMENTS`:

- If it is `on`, `off`, or `status`, run `bullpen mode $ARGUMENTS` and report the result.
- If it is `report`, run `bullpen report` and summarize runs, success rate and
  the estimated savings. Mention that avoided/net-saved numbers are estimates.
- If it is empty, run `bullpen mode status`.
- Otherwise, use the Bullpen skill (`skills/bullpen/SKILL.md`):
  1. Write a self-contained `brief.md` with `files`, `verify`, `timeout_sec`,
     `privacy` and `max_cost_usd`.
  2. Run `bullpen delegate --brief brief.md` (the router picks a backend).
  3. Read only `.bullpen/runs/<run-id>/report.json`.
  4. Land only a `success` run with `bullpen land <run-id>`; otherwise inspect,
     refine the brief once, or discard it.

Do not include secrets, API keys, tokens or `.env` contents in a brief.
