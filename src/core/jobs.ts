import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, open, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { runDir, runsDir } from "./report.js";

/** A run that continues after the command that started it has returned. */
export interface Job {
  pid: number;
  started: string;
}

const jobFile = (repoRoot: string, runId: string, name: string): string =>
  path.join(runDir(repoRoot, runId), name);

export const jobLog = (repoRoot: string, runId: string): string =>
  jobFile(repoRoot, runId, "job.log");

export async function readJob(repoRoot: string, runId: string): Promise<Job | undefined> {
  try {
    return JSON.parse(await readFile(jobFile(repoRoot, runId, "job.json"), "utf8")) as Job;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // Not permitted means it exists.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** True while the job is working: it has not finished and its process exists. */
export async function isRunning(repoRoot: string, runId: string): Promise<boolean> {
  const job = await readJob(repoRoot, runId);
  if (!job || existsSync(jobFile(repoRoot, runId, "job.done"))) return false;
  return alive(job.pid);
}

/** Written once the report and the ledger line are both complete. */
export async function finishJob(repoRoot: string, runId: string): Promise<void> {
  await mkdir(runDir(repoRoot, runId), { recursive: true });
  await writeFile(jobFile(repoRoot, runId, "job.done"), "", "utf8");
}

/** Starts `node <args>` detached, writing its output to the run's log. */
export async function startJob(
  repoRoot: string,
  runId: string,
  args: string[],
): Promise<void> {
  await mkdir(runDir(repoRoot, runId), { recursive: true });
  const log = await open(jobLog(repoRoot, runId), "a");
  try {
    const child = spawn(process.execPath, args, {
      detached: true,
      windowsHide: true,
      stdio: ["ignore", log.fd, log.fd],
    });
    if (child.pid === undefined) throw new Error("could not start the background run");
    const job: Job = { pid: child.pid, started: new Date().toISOString() };
    await writeFile(jobFile(repoRoot, runId, "job.json"), `${JSON.stringify(job)}\n`, "utf8");
    child.unref();
  } finally {
    await log.close();
  }
}

export async function runningJobs(repoRoot: string): Promise<Array<Job & { runId: string }>> {
  let ids: string[];
  try {
    ids = await readdir(runsDir(repoRoot));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const running: Array<Job & { runId: string }> = [];
  for (const runId of ids.sort()) {
    const job = await readJob(repoRoot, runId);
    if (job && (await isRunning(repoRoot, runId))) running.push({ ...job, runId });
  }
  return running;
}
