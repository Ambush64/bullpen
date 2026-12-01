import { appendLanded, appendReview } from "../core/ledger.js";
import { captureReview } from "../core/measure/capture.js";
import { listReports, readReport, realRisks } from "../core/report.js";
import { landRun, resolveRepoRoot, type LandResult } from "../core/workspace.js";

export interface LandOptions {
  repo?: string;
  /** Claude session JSONL used for token capture; see `bullpen mark`. */
  session?: string;
  /** Refuse a run that reports risks, so that they are reviewed first. */
  ifClean?: boolean;
  /** Land on the checked-out branch even if the run started elsewhere. */
  ontoCurrent?: boolean;
}

export async function land(id: string, options: LandOptions = {}): Promise<LandResult> {
  const repoRoot = await resolveRepoRoot(options.repo ?? process.cwd());
  const runId = id === "latest" ? (await listReports(repoRoot))[0]?.run_id : id;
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

  const result = await landRun(repoRoot, runId, {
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
