import type { BackendDefinition } from "../core/registry.js";
import { loadBackend } from "../core/registry.js";
import { lintBrief, parseBriefFile, type Brief, type ParsedBrief } from "../core/brief.js";
import {
  collectErrors,
  collectRisks,
  collectSummary,
  collectText,
  collectUsage,
} from "../core/parsers/index.js";
import type { ProcessResult } from "../core/runner.js";
import { trimSummary, writeReport, type Report, type ReportStatus } from "../core/report.js";
import { appendLedger } from "../core/ledger.js";
import { runNative } from "../core/transports/native.js";
import { runVerify, type VerifyResult } from "../core/verify.js";
import {
  commitChanges,
  createWorkspace,
  makeRunId,
  resolveRepoRoot,
  stageChanges,
  worktreeRelative,
  type Workspace,
} from "../core/workspace.js";

export interface DelegateOptions {
  brief: string;
  backend?: string;
  repo?: string;
  model?: string;
}

export interface DelegateResult {
  report: Report;
  reportPath: string;
}

export function buildPrompt(parsed: ParsedBrief): string {
  const { brief, body } = parsed;
  return [
    "You are a worker agent executing one bounded coding task in an isolated git worktree.",
    "",
    `# ${brief.title}`,
    "",
    `Task class: ${brief.class}`,
    `Only modify these paths: ${brief.files.join(", ")}`,
    `Verify command (bullpen will run it): ${brief.verify}`,
    "",
    body,
    "",
    "## Rules",
    "- Work only inside this repository and only touch the paths listed above.",
    "- Do not add dependencies, push, or change git remotes.",
    "- Do not print secrets, API keys or .env contents.",
    "- Run the verify command yourself when possible.",
    "",
    "When finished, end your reply with:",
    "",
    "## Summary",
    "(at most 120 words: what changed, what you verified, what the reviewer must know)",
    "",
    "## Risks",
    "- (one risk per line, or 'none')",
  ].join("\n");
}

function lastMeaningfulLine(text: string): string {
  const lines = text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return lines[lines.length - 1] ?? "";
}

function classifyFailure(backend: BackendDefinition, result: ProcessResult): string {
  const haystack = `${result.stderr}\n${result.stdout}`.toLowerCase();
  if (
    /(^|\D)429(\D|$)|rate limit|too many requests|out of extra usage|quota/.test(haystack) ||
    backend.quota.cooldown_on.some((needle) => haystack.includes(needle.toLowerCase()))
  ) {
    return "rate_limited";
  }
  if (/(401|403|unauthorized|invalid api key|not logged in|authentication)/.test(haystack)) {
    return "auth";
  }
  return "crash";
}

function failureSummary(
  backend: BackendDefinition,
  status: ReportStatus,
  result: ProcessResult | undefined,
  verify: VerifyResult | undefined,
): string {
  if (status === "timeout") {
    return `Worker ${backend.id} timed out; partial edits may exist in the worktree.`;
  }
  if (status === "no_backend") {
    return `Backend ${backend.id} is not installed or could not start: ${
      result?.spawnError ?? "unknown error"
    }`;
  }
  if (status === "failed_verify") {
    return `Worker ${backend.id} finished but verify failed (exit ${
      verify?.exit_code ?? -1
    }).`;
  }
  if (status === "worker_error") {
    const detail =
      lastMeaningfulLine(result?.stderr ?? "") ||
      lastMeaningfulLine(result?.stdout ?? "") ||
      "no output";
    return `Worker ${backend.id} failed: ${detail}`;
  }
  return `Worker ${backend.id} finished.`;
}

export async function delegate(options: DelegateOptions): Promise<DelegateResult> {
  const started = Date.now();
  const repoRoot = await resolveRepoRoot(options.repo ?? process.cwd());
  const parsed = await parseBriefFile(options.brief);

  const issues = lintBrief(parsed);
  if (issues.length > 0) {
    throw new Error(`brief rejected:\n- ${issues.join("\n- ")}`);
  }

  const backend = await loadBackend(options.backend ?? "opencode");
  if (backend.transport !== "native") {
    throw new Error(
      `backend ${backend.id} uses transport "${backend.transport}"; ACP is Phase 2, only native is implemented`,
    );
  }
  const runId = makeRunId();
  const workspace = await createWorkspace(repoRoot, runId);
  const prompt = buildPrompt(parsed);

  const native = await runNative({
    backend,
    prompt,
    cwd: workspace.worktree,
    timeoutMs: parsed.brief.timeout_sec * 1000,
    ...(options.model !== undefined ? { model: options.model } : {}),
  });

  const result = native.process;
  const errors = collectErrors(native.events);

  let status: ReportStatus;
  let attemptResult: string;
  let verify: VerifyResult | undefined;

  if (result.spawnError) {
    status = /ENOENT/i.test(result.spawnError) ? "no_backend" : "worker_error";
    attemptResult = status === "no_backend" ? "missing" : "crash";
  } else if (result.timedOut) {
    status = "timeout";
    attemptResult = "timeout";
  } else if (result.exitCode !== 0 || errors.length > 0) {
    status = "worker_error";
    attemptResult = classifyFailure(backend, result);
  } else {
    verify = await runVerify(
      parsed.brief.verify,
      workspace.worktree,
      parsed.brief.timeout_sec * 1000,
    );
    status = verify.exit_code === 0 ? "success" : "failed_verify";
    attemptResult = status;
  }

  const staged = await stageChanges(workspace);

  if (status === "success" && staged.files.length > 0) {
    try {
      await commitChanges(
        workspace,
        `bullpen: ${runId} ${parsed.brief.title.replace(/\s+/g, " ")}`,
      );
    } catch (error) {
      throw new Error(
        `verify passed but committing the worktree failed (check git user.name/user.email): ${
          (error as Error).message
        }`,
      );
    }
  }

  const workerSummary = trimSummary(collectSummary(native.events) ?? collectText(native.events));
  const summary =
    workerSummary ||
    (status === "success"
      ? "Worker produced no summary."
      : failureSummary(backend, status, result, verify));

  const usage = collectUsage(native.events);
  const workerTokens = usage
    ? {
        input: Math.round(usage.input),
        output: Math.round(usage.output),
        source: "reported" as const,
      }
    : {
        input: Math.ceil(prompt.length / 4),
        output: Math.ceil(result.stdout.length / 4),
        source: "estimated" as const,
      };

  const report: Report = {
    run_id: runId,
    status,
    backend: backend.id,
    model: options.model ?? backend.models.default,
    attempts: [{ backend: backend.id, result: attemptResult }],
    summary,
    files_changed: staged.files,
    diffstat: staged.diffstat,
    verify: {
      cmd: parsed.brief.verify,
      exit_code: verify?.exit_code ?? -1,
      tail: verify?.tail ?? `not run (${status})`,
    },
    risks: collectRisks(native.events),
    worker_tokens: workerTokens,
    duration_sec: Math.round((Date.now() - started) / 100) / 10,
    worktree: worktreeRelative(workspace),
    branch: workspace.branch,
  };

  const reportPath = await writeReport(repoRoot, report);

  try {
    await appendLedger(report, { repo: repoRoot, class: parsed.brief.class });
  } catch (error) {
    console.error(`bullpen: warning: could not append ledger: ${(error as Error).message}`);
  }

  return { report, reportPath };
}

export function describeRun(report: Report, reportPath: string): string {
  return [
    `run ${report.run_id}: ${report.status} (${report.backend}, ${report.model}) in ${report.duration_sec}s`,
    report.summary,
    `report: ${reportPath}`,
  ].join("\n");
}

export type { Brief, Workspace };
