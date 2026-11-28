import { readReport } from "../core/report.js";
import { landRun, resolveRepoRoot, type LandResult } from "../core/workspace.js";

export interface LandOptions {
  repo?: string;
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

  return landRun(repoRoot, runId);
}
