import path from "node:path";
import { runProcess } from "../../src/core/runner.js";

/** What the model may do without asking. Anything else is denied in headless runs. */
const ALLOWED_TOOLS = [
  "Read",
  "Edit",
  "Write",
  "Glob",
  "Grep",
  "Skill",
  "Bash(npm test:*)",
  "Bash(node:*)",
  "Bash(git status:*)",
  "Bash(git diff:*)",
  "Bash(bullpen:*)",
];

/** Subagent usage would go unmeasured; PowerShell would sidestep the Bash rules. */
const DISALLOWED_TOOLS = ["Agent", "Task", "PowerShell", "WebFetch", "WebSearch"];

export interface ClaudeArgsOptions {
  sessionId: string;
  effort: string;
  model?: string;
  maxBudgetUsd?: number;
}

/** Headless arguments, identical for both arms. The prompt goes on stdin. */
export function claudeArgs(options: ClaudeArgsOptions): string[] {
  return [
    "-p",
    "--output-format",
    "json",
    "--session-id",
    options.sessionId,
    "--permission-mode",
    "acceptEdits",
    "--setting-sources",
    "project",
    "--strict-mcp-config",
    "--allowedTools",
    ALLOWED_TOOLS.join(","),
    "--disallowedTools",
    DISALLOWED_TOOLS.join(","),
    "--effort",
    options.effort,
    ...(options.model !== undefined ? ["--model", options.model] : []),
    ...(options.maxBudgetUsd !== undefined
      ? ["--max-budget-usd", String(options.maxBudgetUsd)]
      : []),
  ];
}

export interface ClaudeCommand {
  command: string;
  prefix: string[];
}

/** Fails early, before any quota is spent, when the executable cannot start. */
export async function claudeVersion(
  claude: ClaudeCommand,
  env: NodeJS.ProcessEnv,
): Promise<string> {
  const result = await runProcess(claude.command, [...claude.prefix, "--version"], {
    cwd: process.cwd(),
    env,
    timeoutMs: 30_000,
  });
  const version = result.stdout.trim();
  if (result.exitCode !== 0 || version === "") {
    const detail = result.spawnError ?? `exit code ${result.exitCode}`;
    throw new Error(`cannot run ${[claude.command, ...claude.prefix].join(" ")}: ${detail}`);
  }
  return version;
}

export function resolveClaude(options: {
  real: boolean;
  claude?: string;
  env: NodeJS.ProcessEnv;
}): ClaudeCommand {
  const script = (file: string): boolean => /\.m?js$/i.test(file);
  const viaNode = (file: string): ClaudeCommand => ({
    command: process.execPath,
    prefix: [path.resolve(file)],
  });

  if (!options.real) {
    if (options.claude === undefined || !script(options.claude)) {
      throw new Error(
        "without --real, --claude must name a stand-in .mjs or .js script; pass --real to spend quota",
      );
    }
    return viaNode(options.claude);
  }

  const command = options.claude ?? (options.env.CLAUDE_CODE_EXECPATH || "claude");
  if (/\.(cmd|bat)$/i.test(command)) {
    throw new Error(`${command} is a shell shim; pass --claude with the claude executable itself`);
  }
  return script(command) ? viaNode(command) : { command, prefix: [] };
}
