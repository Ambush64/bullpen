import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { TaskClass } from "./brief.js";
import { REPORT_STATUSES, type Report } from "./report.js";
import { bullpenHome } from "../util/paths.js";

/** PLAN.md §4.4 — one JSON object per line in ~/.bullpen/ledger.jsonl. */
export const LedgerLineSchema = z.object({
  run_id: z.string().min(1),
  ts: z.string().min(1),
  repo: z.string().min(1),
  class: z.enum([
    "tests",
    "refactor",
    "migration",
    "boilerplate",
    "docs",
    "explore",
    "bugfix",
    "review",
  ]),
  backend: z.string(),
  status: z.enum(REPORT_STATUSES),
  orchestrator_tokens_spent: z.object({
    brief: z.number().int().nonnegative(),
    review: z.number().int().nonnegative(),
  }),
  worker_tokens: z.number().int().nonnegative(),
  est_orchestrator_tokens_avoided: z.number().int().nonnegative(),
  net_saved_est: z.number().int(),
  measurement: z.enum(["session-jsonl", "estimate"]),
});

export type LedgerLine = z.infer<typeof LedgerLineSchema>;

export function ledgerPath(): string {
  return path.join(bullpenHome(), "ledger.jsonl");
}

/**
 * Read the append-only ledger. A missing file is an empty ledger; a malformed
 * line is an error with its 1-based line number so the user can fix it.
 */
export async function readLedger(): Promise<LedgerLine[]> {
  let raw: string;
  try {
    raw = await readFile(ledgerPath(), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }

  const lines: LedgerLine[] = [];
  raw.split(/\r?\n/).forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed === "") return;
    try {
      lines.push(LedgerLineSchema.parse(JSON.parse(trimmed)));
    } catch (error) {
      throw new Error(
        `invalid ledger line ${index + 1}: ${(error as Error).message}`,
      );
    }
  });
  return lines;
}

/** A run may have several lines; the last one written is current. */
export function latestPerRun(lines: LedgerLine[]): LedgerLine[] {
  return [...new Map(lines.map((line) => [line.run_id, line])).values()];
}

/** PLAN.md §8.3 default avoided-cost model. */
export function estimateAvoidedTokens(workerInput: number, workerOutput: number): number {
  return Math.max(0, Math.round(workerInput * 0.6 + workerOutput));
}

async function writeLine(line: LedgerLine): Promise<void> {
  const target = ledgerPath();
  await mkdir(path.dirname(target), { recursive: true });
  await appendFile(target, `${JSON.stringify(line)}\n`, "utf8");
}

export interface LedgerContext {
  repo: string;
  class: TaskClass;
  /** Measured from the orchestrator session JSONL after `bullpen mark`. */
  briefTokens?: number;
  reviewTokens?: number;
  /** Defaults to session-jsonl when either token count is supplied. */
  measurement?: LedgerLine["measurement"];
  now?: Date;
}

/**
 * Appends a run's ledger line. Without measured orchestrator tokens it records
 * zeros and marks the line as an estimate; callers that measured a Claude
 * session pass brief/review counts and get a `session-jsonl` line.
 */
export async function appendLedger(report: Report, context: LedgerContext): Promise<LedgerLine> {
  const briefTokens = context.briefTokens ?? 0;
  const reviewTokens = context.reviewTokens ?? 0;
  const workerTokens = report.worker_tokens.input + report.worker_tokens.output;
  // Nothing is avoided until the work is accepted; see appendLanded.
  const avoided = 0;
  const measured =
    context.briefTokens !== undefined || context.reviewTokens !== undefined;
  const measurement =
    context.measurement ?? (measured ? ("session-jsonl" as const) : ("estimate" as const));

  const line: LedgerLine = LedgerLineSchema.parse({
    run_id: report.run_id,
    ts: (context.now ?? new Date()).toISOString(),
    repo: context.repo,
    class: context.class,
    backend: report.backend,
    status: report.status,
    orchestrator_tokens_spent: { brief: briefTokens, review: reviewTokens },
    worker_tokens: workerTokens,
    est_orchestrator_tokens_avoided: avoided,
    net_saved_est: avoided - briefTokens - reviewTokens,
    measurement,
  });

  await writeLine(line);
  return line;
}

/**
 * Credits a landed run with its avoided-token estimate by appending a newer
 * copy of its line. Returns nothing for a run the ledger does not have or one
 * already credited.
 */
export async function appendLanded(report: Report): Promise<LedgerLine | undefined> {
  const current = latestPerRun(await readLedger()).find(
    (line) => line.run_id === report.run_id,
  );
  if (!current) return undefined;

  const avoided = estimateAvoidedTokens(
    report.worker_tokens.input,
    report.worker_tokens.output,
  );
  if (current.est_orchestrator_tokens_avoided === avoided) return undefined;

  const { brief, review } = current.orchestrator_tokens_spent;
  const line: LedgerLine = LedgerLineSchema.parse({
    ...current,
    est_orchestrator_tokens_avoided: avoided,
    net_saved_est: avoided - brief - review,
  });

  await writeLine(line);
  return line;
}

/**
 * Appends a newer copy of a run's line after the worker revised it, keeping
 * what the orchestrator spent.
 */
export async function appendRevision(report: Report): Promise<LedgerLine | undefined> {
  const current = latestPerRun(await readLedger()).find(
    (line) => line.run_id === report.run_id,
  );
  if (!current) return undefined;

  const line: LedgerLine = LedgerLineSchema.parse({
    ...current,
    status: report.status,
    worker_tokens: report.worker_tokens.input + report.worker_tokens.output,
  });

  await writeLine(line);
  return line;
}

/**
 * Appends a newer copy of a run's line with its measured review tokens. The
 * original `ts` is kept so report windows do not shift. Returns nothing for a
 * run the ledger does not have.
 */
export async function appendReview(
  runId: string,
  reviewTokens: number,
): Promise<LedgerLine | undefined> {
  const current = latestPerRun(await readLedger()).find((line) => line.run_id === runId);
  if (!current) return undefined;

  const { brief } = current.orchestrator_tokens_spent;
  const line: LedgerLine = LedgerLineSchema.parse({
    ...current,
    orchestrator_tokens_spent: { brief, review: reviewTokens },
    net_saved_est: current.est_orchestrator_tokens_avoided - brief - reviewTokens,
    measurement: "session-jsonl",
  });

  await writeLine(line);
  return line;
}
