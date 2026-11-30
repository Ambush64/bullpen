# `bullpen suggest` (short design)

Approved 2026-11-30.

## Intent

Before spending quota, a person asks whether a task is worth delegating, giving
a prompt or a Markdown task file. It replaces the README's task-size table as
the way to decide.

## Approaches

1. **Local rules (chosen):** read the text, count lines in the files it names,
   apply the size limits and the "keep it" list. Instant, free, repeatable;
   rough, so it may answer "unsure".
2. Ask the worker model: better at free text, but slow, spends quota and varies.

## Behaviour

`bullpen suggest "<task>"` or `bullpen suggest --file task.md`, with optional
`--class`, `--files`, `--repo` and `--json`. A brief's front matter supplies
class, files and verify.

Verdicts, in order:

1. Security-sensitive or design work: do it yourself.
2. No recognisable task class: unsure.
3. Many files or lines to read (5 files or 400 lines): delegate.
4. Expected changed lines: 100 or more delegate, otherwise do it yourself
   (50 to 99 is called borderline).
5. No size to go on: unsure.

Expected lines come from a number in the text ("about 200 lines"), else from
the named source files: tests are 5 times the source (measured 4.3 to 7.8),
docs, refactors and migrations half of it. Other classes are not estimated.

When the verdict is delegate it prints the command to run.

## Limits

- Only files inside the repository are counted; `.env` files are never read.
- Nothing leaves the machine and nothing is written.
- The skill does not call it: an extra turn costs the tokens it would protect.
- The ratios and limits rest on a few Haiku runs of test writing.
