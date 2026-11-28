# Backend findings (Phase 0)

Checked on 2026-11-28 on Windows 11, Node v24.11.1, git 2.52.0.

Commands used (output captured, not guessed):

```
opencode --version
opencode --help
opencode run --help
codex --version
codex --help
codex exec --help
kilo --version        # not found
```

## opencode — VERIFIED

- Version: `opencode v2.0.32`
- Binary: `C:\Users\<user>\AppData\Roaming\npm\opencode.ps1` (npm global install)
- Headless entry: `opencode run [flags] [<message...>]`
- Verified flags on `opencode run`:
  - `--model, -m <provider/model#variant>` (matches PLAN.md)
  - `--format <default|json>` — there is **no `jsonl` choice**
  - `--auto` — auto-approve permissions that are not explicitly denied (needed for non-interactive edits)
  - `--session, -s`, `--continue, -c`, `--fork`, `--agent`, `--file, -f`, `--title`, `--thinking`
  - `--standalone`, `--server`
- Prompt is a positional argument (`[<message...>]`), so `prompt_via: arg` is correct.
- Surprises:
  - The v2 CLI is subcommand-based; `opencode help` now lists `run`, `models`, `acp`, `serve`, etc.
  - `--format json` exists, but the shape of that JSON stream was **not** verified without spending a real model call. Phase 1 therefore keeps `output: text` (as in PLAN.md §4.3) and omits `--format`.
  - `--auto` is not in the PLAN.md example command but is required in practice for headless file edits.
- Token usage: not verified (needs a real run).
- Rate-limit text: not verified; YAML keeps the PLAN.md cooldown strings.

## kilo — NOT INSTALLED — flags unverified

- `kilo --version` fails with "not found" on this machine.
- The YAML uses the invocation from PLAN.md §5 (`kilo run --auto --format json "<prompt>"`) and is marked unverified.
- Re-check with `kilo run --help` before trusting `output: json` or the model label.

## codex — VERIFIED

- Version: `codex-cli 0.161.0`
- Binary: `C:\Users\<user>\AppData\Local\Programs\OpenAI\Codex\bin\codex.exe`
- Headless entry: `codex exec [OPTIONS] [PROMPT]` (alias `codex e`)
- Verified flags on `codex exec`:
  - `--json` — prints events to stdout as JSONL (this is the JSONL parser target)
  - `-s, --sandbox <read-only|workspace-write|danger-full-access>`
  - `--skip-git-repo-check`
  - `-m, --model <MODEL>`
  - `-C, --cd <DIR>`, `--add-dir`, `--worktree`
  - `-o, --output-last-message <FILE>`
  - `--ephemeral`, `--ignore-user-config`, `--ignore-rules`
  - `-c, --config <key=value>`, `--enable`, `--disable`
- Prompt can be positional, from stdin (`-`), or appended from piped stdin.
- Surprises:
  - There is no `--full-auto` / `--auto` flag in this version. The old shortcut is gone.
  - The default sandbox is not stated in `--help`; bullpen passes `-s workspace-write` explicitly so the worker can edit its worktree.
  - `--dangerously-bypass-approvals-and-sandbox` exists but is deliberately **not** used.
  - `--json` is a boolean (JSONL), not a format string.
- Token usage: `--json` emits turn events; the exact usage event shape was not verified without a real model call. The JSONL parser is tolerant and looks for `usage.input_tokens` / `output_tokens`.
- Exit codes / rate-limit text: not verified without a real run.

## Contract impact

- No verified flag blocks the PLAN.md design.
- Deviations recorded in the final Phase 1 report:
  - opencode gets `--auto` added to its command.
  - codex gets `--json -s workspace-write` and no `-m` (the model label is the CLI default).
  - kilo remains unverified because the CLI is not installed.
