import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { isRunning, jobLog, readJob } from "../core/jobs.js";
import { readReport, reportPath, type Report } from "../core/report.js";
import { resolveRepoRoot } from "../core/workspace.js";

/** Under the 10 minutes an agent's shell command is usually allowed. */
export const DEFAULT_WAIT_SECONDS = 540;
const POLL_MS = 500;

export interface WaitOptions {
  repo?: string;
  timeoutSec?: number;
}

export type WaitResult =
  | { running: true; seconds: number }
  | { running: false; report: Report; reportPath: string };

/** Blocks until a background run has finished, or the time is up. */
export async function waitForRun(runId: string, options: WaitOptions = {}): Promise<WaitResult> {
  const repoRoot = await resolveRepoRoot(options.repo ?? process.cwd());
  const target = reportPath(repoRoot, runId);
  if (!existsSync(target) && !(await readJob(repoRoot, runId))) {
    throw new Error(`there is no run ${runId} in this repository`);
  }

  const seconds = options.timeoutSec ?? DEFAULT_WAIT_SECONDS;
  const deadline = Date.now() + seconds * 1000;
  while (await isRunning(repoRoot, runId)) {
    if (Date.now() >= deadline) return { running: true, seconds };
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }

  if (!existsSync(target)) {
    const log = await readFile(jobLog(repoRoot, runId), "utf8").catch(() => "");
    throw new Error(`run ${runId} stopped without a report:\n${log.slice(-800).trim()}`);
  }
  return { running: false, report: await readReport(repoRoot, runId), reportPath: target };
}
