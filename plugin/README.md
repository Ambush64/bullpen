# Bullpen

A skill and a slash command that let Claude hand a bounded coding task (tests,
refactors, docs, boilerplate) to a cheaper agent CLI working in its own git
worktree, then check and land the result.

## What you need

This plugin holds instructions only. The `bullpen` program and at least one
worker CLI must be installed separately on the machine that runs the session.
See the [install instructions](https://github.com/Ambush64/bullpen#install-from-source).

## Privacy

Whatever a worker reads is sent to that worker's model provider, and some free
models may train on it. Do not delegate code you may not share.

## Use

- `/bullpen <task>` delegates a task.
- `/bullpen suggest <task>` says whether delegating is worth it.
- `/bullpen on`, `off` and `status` control Bullpen mode.

Bullpen is prealpha.
