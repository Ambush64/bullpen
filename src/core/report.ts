import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

export const REPORT_STATUSES = [
  "success",
  "failed_verify",
  "worker_error",
  "timeout",
  "no_backend",
] as const;

export type ReportStatus = (typeof REPORT_STATUSES)[number];

/** PLAN.md §4.2 — report written to .bullpen/runs/<run-id>/report.json. */
export const ReportSchema = z.object({
  run_id: z.string().min(1),
  status: z.enum(REPORT_STATUSES),
  backend: z.string(),
  model: z.string(),
  attempts: z.array(
    z.object({
      backend: z.string(),
      result: z.string(),
    }),
  ),
  summary: z.string(),
  files_changed: z.array(z.string()),
  diffstat: z.string(),
  verify: z.object({
    cmd: z.string(),
    exit_code: z.number().int(),
    tail: z.string(),
  }),
  risks: z.array(z.string()),
  worker_tokens: z.object({
    input: z.number().int().nonnegative(),
    output: z.number().int().nonnegative(),
    source: z.enum(["reported", "estimated", "unknown"]),
  }),
  duration_sec: z.number().nonnegative(),
  worktree: z.string(),
  branch: z.string(),
});

export type Report = z.infer<typeof ReportSchema>;

export const MAX_SUMMARY_WORDS = 150;
/** A second limit for text with few spaces, such as an unparsed log. */
const MAX_SUMMARY_CHARS = 1200;

/**
 * Collapse whitespace and cut the summary to at most `maxWords` words.
 * The ellipsis is attached to the last kept word so the word count stays exact.
 */
export function trimSummary(text: string, maxWords = MAX_SUMMARY_WORDS): string {
  const normalized = text
    .replace(/^#{1,6}\s*summary\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();

  if (normalized === "") {
    return "";
  }

  const words = normalized.split(" ");
  let result = normalized;
  if (words.length > maxWords) {
    const kept = words.slice(0, maxWords);
    kept[kept.length - 1] = `${kept[kept.length - 1]}…`;
    result = kept.join(" ");
  }

  return result.length <= MAX_SUMMARY_CHARS
    ? result
    : `${result.slice(0, MAX_SUMMARY_CHARS - 1)}…`;
}

/** Risks worth reading: workers write "none" when there are none. */
export function realRisks(risks: string[]): string[] {
  return risks.filter((risk) => !/^\s*(none|n\/a)\.?\s*$/i.test(risk));
}

export function runsDir(repoRoot: string): string {
  return path.join(repoRoot, ".bullpen", "runs");
}

export function runDir(repoRoot: string, runId: string): string {
  return path.join(runsDir(repoRoot), runId);
}

export function reportPath(repoRoot: string, runId: string): string {
  return path.join(runDir(repoRoot, runId), "report.json");
}

export async function writeReport(repoRoot: string, report: Report): Promise<string> {
  const validated = ReportSchema.parse(report);
  const target = reportPath(repoRoot, validated.run_id);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, `${JSON.stringify(validated, null, 2)}\n`, "utf8");
  return target;
}

export async function readReport(repoRoot: string, runId: string): Promise<Report> {
  const target = reportPath(repoRoot, runId);
  const raw = await readFile(target, "utf8");
  return ReportSchema.parse(JSON.parse(raw));
}

/** Newest first. Directories without a report.json are ignored. */
export async function listReports(repoRoot: string): Promise<Report[]> {
  let entries: Array<{ name: string; isDirectory(): boolean }>;
  try {
    entries = await readdir(runsDir(repoRoot), { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }

  const reports: Report[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      reports.push(await readReport(repoRoot, entry.name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
  }

  return reports.sort((a, b) => b.run_id.localeCompare(a.run_id));
}
