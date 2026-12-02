import path from "node:path";
import { parseBriefFile } from "../core/brief.js";
import { appendLanded, appendReview } from "../core/ledger.js";
import { captureReview } from "../core/measure/capture.js";
import { listReports, readReport, realRisks, runDir } from "../core/report.js";
import {
  getRunState,
  landRun,
  resolveRepoRoot,
  type LandResult,
} from "../core/workspace.js";

export interface LandOptions {
  repo?: string;
  /** Claude session JSONL used for token capture; see `bullpen mark`. */
  session?: string;
  /** Refuse a run that reports risks, so that they are reviewed first. */
  ifClean?: boolean;
  /** Land on the checked-out branch even if the run started elsewhere. */
  ontoCurrent?: boolean;
}

const DEFAULT_VERIFY_SECONDS = 900;

/** "latest" is only safe while a single successful run is waiting. */
async function latestRun(repoRoot: string): Promise<string | undefined> {
  const reports = await listReports(repoRoot);
  const waiting: string[] = [];
  for (const report of reports) {
    if (report.status !== "success") continue;
    if ((await getRunState(repoRoot, report.run_id)) === "pending") waiting.push(report.run_id);
  }
  if (waiting.length > 1) {
    throw new Error(
      `${waiting.length} runs are waiting to land; name the run: ${waiting.join(", ")}`,
    );
  }
  return reports[0]?.run_id;
}

async function verifyTimeoutMs(repoRoot: string, runId: string): Promise<number> {
  const seconds = await parseBriefFile(path.join(runDir(repoRoot, runId), "brief.md"))
    .then((parsed) => parsed.brief.timeout_sec)
    .catch(() => DEFAULT_VERIFY_SECONDS);
  return seconds * 1000;
}

export async function land(id: string, options: LandOptions = {}): Promise<LandResult> {
  const repoRoot = await resolveRepoRoot(options.repo ?? process.cwd());
  const runId = id === "latest" ? await latestRun(repoRoot) : id;
  if (runId === undefined) {
    throw new Error("there are no runs to land");
  }

  let report;
  try {
    report = await readReport(repoRoot, runId);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(`no report found for run ${runId}`);
    }
    throw error;
  }

  if (report.status !== "success") {
    throw new Error(
      `run ${runId} has status "${report.status}"; only successful runs can be landed`,
    );
  }

  const risks = realRisks(report.risks);
  if (options.ifClean && risks.length > 0) {
    throw new Error(
      `run ${runId} was not landed because it has risks: ${risks.join("; ")}. ` +
        `Review them, then run \`bullpen land ${runId}\` or \`bullpen discard ${runId}\``,
    );
  }

  // A worker that says nothing about risks has not said there are none.
  if (options.ifClean && report.risks.length === 0) {
    throw new Error(
      `run ${runId} was not landed because the worker gave no risk list. ` +
        `Check the diff, then run \`bullpen land ${runId}\` or \`bullpen discard ${runId}\``,
    );
  }

  const result = await landRun(repoRoot, runId, {
    verify: { cmd: report.verify.cmd, timeoutMs: await verifyTimeoutMs(repoRoot, runId) },
    ...(options.ontoCurrent ? { ontoCurrent: true } : {}),
  });
  try {
    await appendLanded(report);
  } catch (error) {
    console.error(
      `bullpen: warning: could not record savings in the ledger: ${(error as Error).message}`,
    );
  }
  await captureReview(runId, options.session, async (tokens) => {
    await appendReview(runId, tokens);
  });
  return result;
}
