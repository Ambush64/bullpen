import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { latestPerRun, LedgerLineSchema, type LedgerLine } from "../../src/core/ledger.js";
import {
  readClaudeSessionUsage,
  weightedTokens,
  type ClaudeUsage,
} from "../../src/core/measure/claude-session.js";
import { findSessionFile } from "../../src/core/measure/session-file.js";
import { runProcess, type ProcessResult } from "../../src/core/runner.js";
import { getRunState } from "../../src/core/workspace.js";
import { claudeArgs, type ClaudeCommand } from "./claude.js";
import { buildPrompt, type Arm, type EvalTask, type Flow } from "./tasks.js";
import { killDescendants } from "./tree.js";
import { prepareRun, removeRun, type RunSpace } from "./workspace.js";

const CHECK_TIMEOUT_MS = 300_000;
const REASON_LIMIT = 300;

export interface BullpenRecord {
  delegated: boolean;
  landed: boolean;
  backend: string | null;
  worker_tokens: number;
  est_avoided: number;
}

export interface RunRecord {
  task: string;
  arm: Arm;
  repeat: number;
  passed: boolean;
  reason: string;
  exit: "ok" | "error" | "timeout";
  usage: ClaudeUsage | null;
  /** Weighted tokens; null means unmeasured, never zero. */
  tokens: number | null;
  cost_usd: number | null;
  wall_sec: number;
  bullpen: BullpenRecord | null;
  /** The run directory, when it was kept. */
  kept?: string;
  /** Fingerprint of the task's prompt and starting files; see `reuse.ts`. */
  inputs?: string;
  /** Copied from an earlier batch instead of run. */
  reused?: boolean;
}

export interface RunOptions {
  claude: ClaudeCommand;
  worker: string;
  flow?: Flow;
  repeat: number;
  effort: string;
  model?: string;
  maxBudgetUsd?: number;
  keep?: boolean;
  fixtureDir: string;
  cliPath: string;
  tmpDir?: string;
  env?: NodeJS.ProcessEnv;
}

interface ClaudeResult {
  is_error?: boolean;
  total_cost_usd?: number;
  result?: string;
}

function parseResult(stdout: string): ClaudeResult {
  const text = stdout.trim();
  for (const candidate of [text, text.split(/\r?\n/).at(-1) ?? ""]) {
    try {
      const value: unknown = JSON.parse(candidate);
      if (value !== null && typeof value === "object") return value as ClaudeResult;
    } catch {
      // Not JSON; try the last line.
    }
  }
  return {};
}

function trim(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, REASON_LIMIT);
}

function exitOf(
  process: ProcessResult,
  result: ClaudeResult,
  timeoutSec: number,
): { exit: RunRecord["exit"]; reason: string } {
  if (process.timedOut) return { exit: "timeout", reason: `timed out after ${timeoutSec}s` };
  if (process.spawnError !== undefined) {
    return { exit: "error", reason: trim(process.spawnError) };
  }
  if (process.exitCode !== 0 || result.is_error === true) {
    const detail = process.stderr.trim() || result.result || `exit code ${process.exitCode}`;
    return { exit: "error", reason: trim(detail) };
  }
  return { exit: "ok", reason: "" };
}

async function measure(env: NodeJS.ProcessEnv, sessionId: string): Promise<ClaudeUsage | null> {
  const file = await findSessionFile(undefined, { ...env, CLAUDE_CODE_SESSION_ID: sessionId });
  if (file === undefined) return null;
  const usage = await readClaudeSessionUsage(file);
  return usage.blocks === 0 ? null : usage;
}

/** Reads the run's own ledger without touching this process's BULLPEN_HOME. */
async function ledgerOf(home: string): Promise<LedgerLine[]> {
  let raw: string;
  try {
    raw = await readFile(path.join(home, "ledger.jsonl"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return raw.split(/\r?\n/).flatMap((line) => {
    try {
      return [LedgerLineSchema.parse(JSON.parse(line))];
    } catch {
      return [];
    }
  });
}

async function bullpenRecord(space: RunSpace): Promise<BullpenRecord> {
  const lines = latestPerRun(await ledgerOf(space.bullpenHome));
  const landed: LedgerLine[] = [];
  for (const line of lines) {
    if ((await getRunState(space.repo, line.run_id)) === "landed") landed.push(line);
  }
  return {
    delegated: lines.length > 0,
    landed: landed.length > 0,
    backend: (landed.at(-1) ?? lines.at(-1))?.backend ?? null,
    worker_tokens: lines.reduce((sum, line) => sum + line.worker_tokens, 0),
    est_avoided: lines.reduce((sum, line) => sum + line.est_orchestrator_tokens_avoided, 0),
  };
}

/** Runs one task once in one arm, then scores and measures it. */
export async function runArm(task: EvalTask, arm: Arm, options: RunOptions): Promise<RunRecord> {
  const space = await prepareRun(task, arm, options);
  try {
    const sessionId = randomUUID();
    const finished = await runProcess(
      options.claude.command,
      [
        ...options.claude.prefix,
        ...claudeArgs({
          sessionId,
          effort: options.effort,
          ...(options.model !== undefined ? { model: options.model } : {}),
          ...(options.maxBudgetUsd !== undefined ? { maxBudgetUsd: options.maxBudgetUsd } : {}),
        }),
      ],
      {
        cwd: space.repo,
        env: space.env,
        stdin: buildPrompt(task, arm, options.worker, options.flow),
        timeoutMs: task.timeout_sec * 1000,
        onTimeout: killDescendants,
      },
    );
    const result = parseResult(finished.stdout);
    const { exit, reason } = exitOf(finished, result, task.timeout_sec);
    const usage = await measure(space.env, sessionId);
    const bullpen = arm === "bullpen" ? await bullpenRecord(space) : null;

    // The default environment strips secrets: the check imports model-written code.
    const checked = await runProcess(process.execPath, [path.join(task.dir, "check.mjs")], {
      cwd: space.repo,
      timeoutMs: CHECK_TIMEOUT_MS,
    });
    const passed = checked.exitCode === 0;

    return {
      task: task.id,
      arm,
      repeat: options.repeat,
      passed,
      reason:
        reason ||
        (passed ? "" : trim(checked.stderr) || (checked.timedOut ? "the check timed out" : "check failed")),
      exit,
      usage,
      tokens: usage === null ? null : weightedTokens(usage),
      cost_usd: typeof result.total_cost_usd === "number" ? result.total_cost_usd : null,
      wall_sec: Math.round(finished.durationMs / 1000),
      bullpen,
      ...(options.keep ? { kept: space.root } : {}),
    };
  } finally {
    if (!options.keep) await removeRun(space);
  }
}
