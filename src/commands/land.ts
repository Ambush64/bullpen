import { appendLanded, appendReview } from "../core/ledger.js";
import { captureReview } from "../core/measure/capture.js";
import { readReport } from "../core/report.js";
import { landRun, resolveRepoRoot, type LandResult } from "../core/workspace.js";

export interface LandOptions {
  repo?: string;
  /** Claude session JSONL used for token capture; see `bullpen mark`. */
  session?: string;
}

export async function land(runId: string, options: LandOptions = {}): Promise<LandResult> {
  const repoRoot = await resolveRepoRoot(options.repo ?? process.cwd());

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

  const result = await landRun(repoRoot, runId);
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
