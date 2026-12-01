import { readFile } from "node:fs/promises";
import path from "node:path";
import { lintBrief, parseBrief, type ParsedBrief } from "../core/brief.js";
import { appendRevision } from "../core/ledger.js";
import { acquireLock } from "../core/lock.js";
import {
  listReports,
  readReport,
  realRisks,
  runDir,
  trimSummary,
  writeReport,
  type Report,
} from "../core/report.js";
import { loadBackend } from "../core/registry.js";
import { collectRisks, collectSummary } from "../core/parsers/index.js";
import {
  changesSinceStart,
  commitChanges,
  getRunState,
  resolveRepoRoot,
  stageChanges,
  workspaceFor,
} from "../core/workspace.js";
import {
  allRisks,
  buildPrompt,
  outsideScope,
  runFollowUp,
  workerUsage,
  type DelegateResult,
} from "./delegate.js";

export interface ReviseOptions {
  /** What the reviewer wants changed. */
  feedback: string;
  repo?: string;
}

export function buildRevisionPrompt(parsed: ParsedBrief, feedback: string): string {
  return [
    buildPrompt(parsed),
    "",
    "## Revision",
    "Your earlier version is already in the worktree. A reviewer asks for these",
    "changes. Make each of them, keep the rest of the work, and do not delete or",
    "weaken existing tests. The rules and the way to finish above still apply.",
    "",
    feedback.trim(),
  ].join("\n");
}

async function storedBrief(repoRoot: string, runId: string): Promise<ParsedBrief> {
  const file = path.join(runDir(repoRoot, runId), "brief.md");
  try {
    return parseBrief(await readFile(file, "utf8"), file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(`run ${runId} has no stored brief, so it cannot be revised`);
    }
    throw error;
  }
}

function addUsage(
  before: Report["worker_tokens"],
  added: Report["worker_tokens"],
): Report["worker_tokens"] {
  return {
    input: before.input + added.input,
    output: before.output + added.output,
    source: before.source === added.source ? before.source : "estimated",
  };
}

/**
 * Sends the reviewer's feedback to the worker that did the run. The earlier
 * version survives unless the revised one passes verify.
 */
export async function revise(id: string, options: ReviseOptions): Promise<DelegateResult> {
  const started = Date.now();
  const repoRoot = await resolveRepoRoot(options.repo ?? process.cwd());
  const runId = id === "latest" ? (await listReports(repoRoot))[0]?.run_id : id;
  if (runId === undefined) throw new Error("there are no runs to revise");

  let report: Report;
  try {
    report = await readReport(repoRoot, runId);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(`no report found for run ${runId}`);
    }
    throw error;
  }

  const state = await getRunState(repoRoot, runId);
  if (state !== "pending") throw new Error(`run ${runId} was already ${state}`);
  if (report.status !== "success" && report.status !== "failed_verify") {
    throw new Error(`run ${runId} has status "${report.status}"; there is no work to revise`);
  }
  if (options.feedback.trim() === "") throw new Error("--feedback must say what to change");

  const parsed = await storedBrief(repoRoot, runId);
  const issues = lintBrief({ ...parsed, raw: `${parsed.raw}\n${options.feedback}` });
  if (issues.length > 0) throw new Error(`feedback rejected:\n- ${issues.join("\n- ")}`);

  const backend = await loadBackend(report.backend);
  const model = report.model === backend.models.default ? undefined : report.model;

  const workspace = workspaceFor(repoRoot, runId);
  const release = await acquireLock(`backend-${backend.id}`, {
    timeoutMs: 120_000,
    staleMs: 30 * 60_000,
  });
  let pass;
  try {
    // A failed first run has its work staged only; keep it that way if this fails.
    await stageChanges(workspace);
    pass = await runFollowUp(
      backend,
      workspace,
      parsed,
      model,
      buildRevisionPrompt(parsed, options.feedback),
    );
  } finally {
    await release();
  }

  const { outcome } = pass;
  const accepted = outcome.kind === "success";
  const changes = await changesSinceStart(workspace);
  if (accepted) {
    await commitChanges(workspace, `bullpen: ${runId} revision`);
  }

  const added = accepted ? realRisks(collectRisks(outcome.events)) : [];
  const earlier = realRisks(report.risks).filter(
    (risk) => !risk.startsWith("changed files outside the brief"),
  );
  const revised: Report = {
    ...report,
    ...(accepted
      ? {
          status: "success" as const,
          summary: trimSummary(collectSummary(outcome.events) ?? "") || report.summary,
          verify: {
            cmd: report.verify.cmd,
            exit_code: outcome.verify?.exit_code ?? -1,
            tail: outcome.verify?.tail ?? "",
          },
          files_changed: changes.files,
          diffstat: changes.diffstat,
          risks: allRisks(
            added.length > 0 ? [...new Set([...earlier, ...added])] : report.risks,
            outsideScope(changes.files, parsed.brief.files),
          ),
        }
      : {}),
    attempts: [...report.attempts, { backend: backend.id, result: `revise:${outcome.kind}` }],
    worker_tokens: addUsage(report.worker_tokens, workerUsage([pass])),
    duration_sec: Math.round((report.duration_sec + (Date.now() - started) / 1000) * 10) / 10,
  };

  const reportPath = await writeReport(repoRoot, revised);
  try {
    await appendRevision(revised);
  } catch (error) {
    console.error(`bullpen: warning: could not append ledger: ${(error as Error).message}`);
  }
  return { report: revised, reportPath };
}
