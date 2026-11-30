# Backend findings (Phase 0 + Phase 2 + Phase 3)

> The Phase 0 section is kept for history. The Phase 2 and Phase 3 sections
> below supersede it for current installs, flags and doctor behavior.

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

## kilo — NOT INSTALLED in Phase 0 (installed and verified in Phase 2)

- In Phase 0, `kilo --version` failed with "not found" on this machine, so the
  YAML used the PLAN.md §5 invocation and was marked unverified.
- Phase 2 installed Kilo 7.8.40 and verified `kilo run --auto --format json
  "<prompt>"`; the JSON output shape is still unverified without a real run.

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
  - kilo was unverified in Phase 0; it is installed and its flags are verified
    in Phase 2.

# Backend findings (Phase 2)

Checked on 2026-11-29 on the same Windows 11 / Node v24.11.1 machine.

## Installed in Phase 2

| Tool | Version | Install |
| --- | --- | --- |
| Kilo CLI | 7.8.40 | `npm install -g @kilocode/cli` |
| Qwen Code | 0.28.7 | `npm install -g @qwen-code/qwen-code` |
| acpx | 0.23.0 | `npm install -g acpx` |
| Kimi Code CLI | 2.8.1 | official `install.ps1`, with `KIMI_NO_MODIFY_PATH=1`; binary at `%USERPROFILE%\.kimi-code\bin\kimi.exe` |
| Mistral Vibe | 3.1.5 | `uv tool install mistral-vibe`; binary at `%USERPROFILE%\.local\bin\vibe.exe` |

The Kimi installer downloads from `https://code.kimi.com/kimi-code/binaries/`, verifies a
SHA-256 checksum, and writes to `%USERPROFILE%\.kimi-code`. PATH was deliberately not
modified by the installer; the YAML uses `kimi`, so a normal install (without
`KIMI_NO_MODIFY_PATH`) is required for PATH-based discovery.

Not installed:

- **Antigravity / `agy`** — npm packages named `agy` and `antigravity` are empty
  placeholders (0.0.0). No verified public CLI was found. `backends/agy.yaml` remains
  unverified.
- **Ollama** — needed by `backends/local.yaml`; not installed.
- **OpenRouter auth** - needed by `backends/openrouter-free.yaml`; not configured for
  this check.
- **Claude Code CLI** - `claude` is not installed on this machine. `backends/claude.yaml`
  follows the official CLI reference (Phase 3) and remains unverified locally.

## Verified flags

### Kilo CLI 7.8.40 — VERIFIED

- `kilo run --help` confirms `kilo run [message..]`, `--auto`, `--format <default|json>`,
  `-m, --model <provider/model>`, `--print-logs`, `--log-level`, `--pure`.
- `kilo --version` prints a banner on stderr; doctor captures stdout only, so the version
  is clean.
- The JSON output shape was not verified without a real model call. `backends/kilo.yaml`
  keeps `output: json` and the CLI-default model.

### Qwen Code 0.28.7 — VERIFIED

- `qwen --help` confirms the prompt is positional (`qwen [query..]`), `-p/--prompt` still
  works but is described as deprecated, `-y/--yolo` auto-approves, and
  `--output-format` accepts `text`, `json` and `stream-json`.
- `qwen auth` was removed from this build; use BYOK provider config or a local provider.
- The JSON output shape was not verified without a real model call.

### acpx 0.23.0 — VERIFIED

- Top-level: `acpx [options] [command] [prompt...]`.
- Global flags include `--agent <command>`, `--cwd <dir>`, `--approve-all`,
  `--approve-reads`, `--deny-all`, `--format <text|json|quiet>`, `--model <id>`.
- One-shot form: `acpx --approve-all <agent> exec "<prompt>"`. `acpx exec --help`
  confirms `exec [options] [prompt...]` and `-f/--file`.
- `backends/acp:<agent>` is synthesized in `src/core/registry.ts` with
  `["acpx", "--approve-all", agent, "exec", "{prompt}"]`. `--approve-all` is needed for
  headless edits inside the isolated worktree.

### Kimi Code CLI 2.8.1 — VERIFIED (PLAN correction)

- `kimi --help` confirms:
  - `-p, --prompt <prompt>` for one-shot non-interactive mode. There is **no `--print`**;
    PLAN.md §5's `kimi --print -p ...` is wrong for this version.
  - `--output-format <text|stream-json>`.
  - `--auto` (never ask), `-y/--yolo`, `-m/--model`.
- `backends/kimi.yaml` therefore uses
  `kimi -p "{prompt}" --output-format stream-json --auto`.
- `kimi doctor` only validates `config.toml`/`tui.toml`; it is not an auth check, so the
  backend has no `auth_check`.
- stream-json shape is unverified without a real call.

### Mistral Vibe 3.1.5 — VERIFIED

- `vibe --help` confirms:
  - `-p, --prompt [<PROMPT>]` headless mode.
  - `--output <text|json|streaming>`.
  - `--auto-approve`, `--max-turns`, `--max-price`, `--workdir`.
- `backends/vibe.yaml` uses
  `vibe -p "{prompt}" --output json --auto-approve --max-turns 40`.
- The free tier is limited; paid/BYOK keys are possible. JSON shape is unverified.

### Claude Code CLI -- DOCUMENTED, NOT INSTALLED (Phase 3)

- The official CLI reference documents `claude -p "<prompt>" --output-format
  json --permission-mode acceptEdits` for non-interactive use. `-p/--print`
  exits after the response; `--output-format` accepts `text`, `json` and
  `stream-json`; `--model` accepts an alias such as `haiku`/`sonnet` or a full
  model id.
- `backends/claude.yaml` uses the documented command without `--model`, so it
  inherits the user's configured Claude model. It is intended for Codex or
  OpenCode as orchestrator and is deliberately **not** in the default chains,
  so Claude-as-orchestrator does not delegate to itself unless explicitly
  pinned with `--backend claude`.
- `acceptEdits` permits file edits in the isolated worktree. Bash approval
  still depends on the user's settings; use a worker CLI with `--auto`/`-y`
  when unattended shell commands are required.
- JSON output/usage shape is unverified locally because `claude` is not
  installed. Do not run a real model call in automated tests.

## Auth probes used by `bullpen doctor`

Doctor runs a non-billable probe when the YAML has `auth_check`, reads **only the exit
code**, and never stores or prints stdout/stderr because those may contain account data.

| Backend | Probe |
| --- | --- |
| opencode | `opencode auth list` |
| kilo | `kilo auth list` |
| codex | `codex login status` |
| claude | `claude auth status` (documented; not installed here) |
| local, openrouter-free | no provider-specific probe; doctor reports `skipped` |
| kimi, vibe, qwen, agy | no safe non-billable auth probe; doctor reports `skipped` |

A probe that exits 0 is a smoke test, not proof that the provider is configured. Doctor
therefore marks a failed probe as unhealthy but does **not** auto-clear an existing
unhealthy mark; use `bullpen doctor --reset` after fixing credentials. Cooldowns are
cleared only by `--reset` or expiry.

## Phase 2 doctor verification (2026-11-30)

`bullpen doctor --json` was run against the real installed CLIs with a temporary
`BULLPEN_HOME` (so the real `~/.bullpen` was not touched). Results:

- Detected: `opencode` v2.0.32, `codex` 0.161.0, `kilo` 7.8.40, `kimi` 2.8.1,
  `qwen` 0.28.7, `vibe` 3.1.5 and the `fake` node backend.
- Missing: `agy` (no public CLI; npm placeholders).
- Auth probe `ok`: `codex login status`, `kilo auth list`,
  `opencode auth list`.
- Auth probe `skipped`: `fake`, `kimi`, `qwen`, `vibe`, `local`,
  `openrouter-free`, `agy`.
- `local` and `openrouter-free` detect through the `opencode` binary but have
  no provider-specific probe (Ollama / OpenRouter respectively).

Only exit codes were read. Doctor does not store or print probe stdout/stderr,
because those may contain account details. `--reset` is the explicit way to
clear an unhealthy mark or cooldown after fixing credentials.

## Still unverified

- Output JSON/JSONL shapes for opencode `--format json`, kilo `--format json`, qwen
  `--output-format json`, vibe `--output json`, kimi `--output-format stream-json` and
  codex `--json` usage events. The parsers are tolerant and fall back to text.
- Real rate-limit/auth exit codes for every backend. `delegate` supplements the YAML
  `cooldown_on` strings with generic 429/401/403/quota matching.
- `agy` flags and non-TTY behavior.
- `local` requires a running Ollama and a pulled model.
- `openrouter-free` model ids and OpenRouter provider prefix; re-check with
  `opencode models`.
- `claude` JSON output, token usage events and Bash-approval behavior; the CLI
  is not installed on this machine.
