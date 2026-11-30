import path from "node:path";
import { latestPerRun, readLedger, type LedgerLine } from "../core/ledger.js";
import { resolveRepoRoot } from "../core/workspace.js";
import { toPosix } from "../util/paths.js";

export type Measurement = "session-jsonl" | "estimate" | "mixed";

export interface BackendSummary {
  backend: string;
  runs: number;
  success: number;
  success_rate: number;
  worker_tokens: number;
  est_avoided_tokens: number;
  net_saved_est: number;
}

export interface ReportSummary {
  runs: number;
  success: number;
  success_rate: number;
  worker_tokens: number;
  orchestrator_tokens: number;
  est_avoided_tokens: number;
  net_saved_est: number;
  measurement: Measurement;
  since: string;
  until: string;
  backends: BackendSummary[];
}

export interface BuildReportOptions {
  /** `all`, or a duration such as `30m`, `24h`, `7d`, `2w`, or an ISO date. */
  since?: string;
  /** Only include ledger lines for this repository path. */
  repo?: string;
  now?: Date;
}

export type ReportOptions = BuildReportOptions;

const DURATION = /^(\d+)([mhdw])$/;

export function parseSince(value: string, now: Date = new Date()): Date {
  if (value === "all") return new Date(0);

  const match = DURATION.exec(value);
  if (match?.[1] && match[2]) {
    const amount = Number(match[1]);
    const unit = match[2];
    const ms =
      unit === "m"
        ? 60_000
        : unit === "h"
          ? 3_600_000
          : unit === "d"
            ? 86_400_000
            : 604_800_000;
    return new Date(now.getTime() - amount * ms);
  }

  const parsed = Date.parse(value);
  if (Number.isFinite(parsed)) return new Date(parsed);

  throw new Error(
    `--since must be all, a duration like 30m/24h/7d/2w, or an ISO date (got "${value}")`,
  );
}

function emptyBackend(backend: string): BackendSummary {
  return {
    backend,
    runs: 0,
    success: 0,
    success_rate: 0,
    worker_tokens: 0,
    est_avoided_tokens: 0,
    net_saved_est: 0,
  };
}

function normalizeRepo(value: string): string {
  const posix = toPosix(path.resolve(value));
  return process.platform === "win32" ? posix.toLowerCase() : posix;
}

function measurementOf(lines: LedgerLine[]): Measurement {
  const kinds = new Set(lines.map((line) => line.measurement));
  if (kinds.size === 0) return "estimate";
  if (kinds.size === 1) return lines[0]?.measurement ?? "estimate";
  return "mixed";
}

/** Older ledgers credited avoided tokens to runs that did not succeed. */
function creditOnlySuccess(line: LedgerLine): LedgerLine {
  if (line.status === "success") return line;
  const { brief, review } = line.orchestrator_tokens_spent;
  return { ...line, est_orchestrator_tokens_avoided: 0, net_saved_est: -(brief + review) };
}

export function buildReport(
  lines: LedgerLine[],
  options: BuildReportOptions = {},
): ReportSummary {
  const now = options.now ?? new Date();
  const since = parseSince(options.since ?? "all", now);
  const repo = options.repo ? normalizeRepo(options.repo) : undefined;

  const selected = latestPerRun(lines).map(creditOnlySuccess).filter((line) => {
    if (Date.parse(line.ts) < since.getTime()) return false;
    if (repo !== undefined && normalizeRepo(line.repo) !== repo) return false;
    return true;
  });

  const byBackend = new Map<string, BackendSummary>();
  let workerTokens = 0;
  let orchestratorTokens = 0;
  let avoided = 0;
  let netSaved = 0;
  let success = 0;

  for (const line of selected) {
    const backend = byBackend.get(line.backend) ?? emptyBackend(line.backend);
    const lineOrchestrator =
      line.orchestrator_tokens_spent.brief + line.orchestrator_tokens_spent.review;

    backend.runs += 1;
    backend.worker_tokens += line.worker_tokens;
    backend.est_avoided_tokens += line.est_orchestrator_tokens_avoided;
    backend.net_saved_est += line.net_saved_est;
    if (line.status === "success") {
      backend.success += 1;
      success += 1;
    }
    byBackend.set(line.backend, backend);

    workerTokens += line.worker_tokens;
    orchestratorTokens += lineOrchestrator;
    avoided += line.est_orchestrator_tokens_avoided;
    netSaved += line.net_saved_est;
  }

  const backends = [...byBackend.values()]
    .map((entry) => ({
      ...entry,
      success_rate: entry.runs === 0 ? 0 : entry.success / entry.runs,
    }))
    .sort((a, b) => b.runs - a.runs || a.backend.localeCompare(b.backend));

  return {
    runs: selected.length,
    success,
    success_rate: selected.length === 0 ? 0 : success / selected.length,
    worker_tokens: workerTokens,
    orchestrator_tokens: orchestratorTokens,
    est_avoided_tokens: avoided,
    net_saved_est: netSaved,
    measurement: measurementOf(selected),
    since: since.toISOString(),
    until: now.toISOString(),
    backends,
  };
}

function pad(value: string, width: number): string {
  return value.length >= width ? value : value + " ".repeat(width - value.length);
}

function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

export function formatReportTable(summary: ReportSummary): string {
  if (summary.runs === 0) {
    return `no runs in this window (${summary.since}..${summary.until})`;
  }

  const header = [
    "RUNS",
    "SUCCESS",
    "WORKER TOKENS",
    "ORCH TOKENS",
    "AVOIDED (EST)",
    "NET SAVED (EST)",
    "MEASUREMENT",
  ];
  const row = [
    String(summary.runs),
    percent(summary.success_rate),
    String(summary.worker_tokens),
    String(summary.orchestrator_tokens),
    String(summary.est_avoided_tokens),
    String(summary.net_saved_est),
    summary.measurement,
  ];

  const backendHeader = ["BACKEND", "RUNS", "SUCCESS", "WORKER", "AVOIDED", "NET"];
  const backendRows = summary.backends.map((backend) => [
    backend.backend,
    String(backend.runs),
    percent(backend.success_rate),
    String(backend.worker_tokens),
    String(backend.est_avoided_tokens),
    String(backend.net_saved_est),
  ]);

  const widths = header.map((title, index) =>
    Math.max(title.length, row[index]?.length ?? 0, ...backendRows.map((cells) => cells[index]?.length ?? 0)),
  );
  const backendWidths = backendHeader.map((title, index) =>
    Math.max(title.length, ...backendRows.map((cells) => cells[index]?.length ?? 0)),
  );

  const lines = [
    header.map((title, index) => pad(title, widths[index] ?? title.length)).join("  "),
    row.map((cell, index) => pad(cell, widths[index] ?? cell.length)).join("  "),
    "",
    backendHeader
      .map((title, index) => pad(title, backendWidths[index] ?? title.length))
      .join("  "),
    ...backendRows.map((cells) =>
      cells
        .map((cell, index) => pad(cell, backendWidths[index] ?? cell.length))
        .join("  "),
    ),
    "",
    "Avoided and net-saved are estimates, credited to landed runs only; worker tokens are reported or estimated per run.",
  ];

  return lines.join("\n");
}

/**
 * Reads ~/.bullpen/ledger.jsonl. `--repo` narrows to one repository; all other
 * filtering/aggregation is pure and covered by unit tests.
 */
export async function report(options: ReportOptions = {}): Promise<ReportSummary> {
  const lines = await readLedger();
  const repoRoot = options.repo
    ? await resolveRepoRoot(options.repo)
    : undefined;

  return buildReport(lines, {
    since: options.since,
    now: options.now,
    ...(repoRoot !== undefined ? { repo: repoRoot } : {}),
  });
}
