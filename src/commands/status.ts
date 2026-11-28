import { listReports, type Report } from "../core/report.js";
import { getRunState, resolveRepoRoot, type RunState } from "../core/workspace.js";

export interface StatusRow {
  report: Report;
  state: RunState;
}

export async function statusRows(repoRoot: string): Promise<StatusRow[]> {
  const reports = await listReports(repoRoot);
  const rows: StatusRow[] = [];
  for (const report of reports) {
    rows.push({ report, state: await getRunState(repoRoot, report.run_id) });
  }
  return rows;
}

export async function status(options: { repo?: string } = {}): Promise<StatusRow[]> {
  const repoRoot = await resolveRepoRoot(options.repo ?? process.cwd());
  return statusRows(repoRoot);
}

function pad(value: string, width: number): string {
  return value.length >= width ? value : value + " ".repeat(width - value.length);
}

export function formatStatusTable(rows: StatusRow[]): string {
  if (rows.length === 0) {
    return "no runs";
  }

  const header = ["RUN ID", "STATUS", "STATE", "BACKEND", "FILES"];
  const body = rows.map((row) => [
    row.report.run_id,
    row.report.status,
    row.state,
    row.report.backend,
    String(row.report.files_changed.length),
  ]);

  const widths = header.map((title, index) =>
    Math.max(title.length, ...body.map((cells) => (cells[index] ?? "").length)),
  );

  const lines = [
    header.map((title, index) => pad(title, widths[index] ?? title.length)).join("  "),
    ...body.map((cells) =>
      cells.map((cell, index) => pad(cell, widths[index] ?? cell.length)).join("  "),
    ),
  ];

  return lines.join("\n");
}
