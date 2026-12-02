---
description: Toggle Bullpen mode, check status, or delegate a bounded task
argument-hint: on|off|status|suggest <task>|<task>
---

Handle `$ARGUMENTS`:

- If it is `on`, `off`, or `status`, run `bullpen mode $ARGUMENTS` and report the result.
- If it is `report`, run `bullpen report` and summarize runs, success rate and
  the estimated savings. Mention that avoided/net-saved numbers are estimates and only landed runs
  are credited.
- If it is empty, run `bullpen mode status`.
- If it starts with `suggest`, run `bullpen suggest` with the rest: `--file <path>`
  for a Markdown file, otherwise the task text in single quotes. Report the
  verdict and reasons; do not start the task.
- Otherwise, use the Bullpen skill (`skills/bullpen/SKILL.md`): run one
  `bullpen run --class ... --files ... --verify ... --goal ...` command (or
  `bullpen delegate` for work you check before landing) and follow its "Run" and
  "Result" sections.

Do not include secrets, API keys, tokens or `.env` contents in a goal or brief.
