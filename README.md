# Bullpen

A skill and a slash command that let Claude hand a bounded coding task (tests,
refactors, docs, boilerplate) to a cheaper agent CLI working in its own git
worktree, then check and land the result.

## Another AI model writes the answer

When you delegate, Bullpen passes your request, and the files the worker reads,
to another AI model, and that model writes the code or answer. It is not
necessarily Claude. Which company runs it depends on the worker used. Unless you
pin one, Bullpen picks one for you.

| Worker | Program | Who runs the model |
| --- | --- | --- |
| `opencode` | OpenCode | OpenCode Zen, run by Anomaly (default model: DeepSeek), or the provider of the model you choose |
| `kilo` | Kilo CLI | Kilo Code, or the provider of the model set in Kilo |
| `openrouter-free` | OpenCode | OpenRouter and the provider behind the model (default: a Qwen model) |
| `codex` | Codex CLI | OpenAI |
| `kimi` | Kimi Code CLI | Moonshot AI, or the provider set in its configuration |
| `agy` | Antigravity CLI | Google |
| `qwen` | Qwen Code | the provider whose key you configure, such as Alibaba |
| `vibe` | Mistral Vibe | Mistral AI, or the provider whose key you configure |
| `claude` | Claude Code | Anthropic (only when you pick it) |
| `local` | OpenCode with Ollama | a model on your own machine; nothing is sent out |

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

## About this branch

This `directory` branch holds only the plugin files: the manifest, icon,
command, skill, licence and this readme. It is generated from the `plugin/`
folder of the `phase3` branch, so changes are made there, not here. The
Bullpen command line tool is not in this branch; its source is at
https://github.com/Ambush64/bullpen.
