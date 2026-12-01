import type { RunMeta } from "./results.js";
import type { RunRecord } from "./run.js";

const COLUMNS = [
  "Task",
  "Alone passed",
  "Alone tokens",
  "Alone time",
  "Bullpen passed",
  "Bullpen tokens",
  "Bullpen time",
  "Delegated",
  "Landed",
  "Worker",
  "Savings",
];

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle]!;
  return sorted.length % 2 === 1 ? upper : Math.round((sorted[middle - 1]! + upper) / 2);
}

function tokensOf(records: RunRecord[]): number | null {
  return median(records.flatMap((record) => (record.tokens === null ? [] : [record.tokens])));
}

function savings(alone: number, bullpen: number): string {
  return alone === 0 ? "n/a" : `${Math.round((1 - bullpen / alone) * 100)}%`;
}

function ratio(records: RunRecord[], test: (record: RunRecord) => boolean): string {
  return `${records.filter(test).length}/${records.length}`;
}

interface TaskSummary {
  row: string[];
  alone: number | null;
  bullpen: number | null;
  allPassed: boolean;
  /** Median ledger estimate over landed Bullpen runs. */
  avoided: number | null;
}

function summarize(task: string, records: RunRecord[]): TaskSummary {
  const alone = records.filter((record) => record.arm === "alone");
  const bullpen = records.filter((record) => record.arm === "bullpen");
  const aloneTokens = tokensOf(alone);
  const bullpenTokens = tokensOf(bullpen);
  const time = (list: RunRecord[]): string => {
    const value = median(list.map((record) => record.wall_sec));
    return value === null ? "n/a" : `${value}s`;
  };
  const workers = [...new Set(bullpen.flatMap((record) => record.bullpen?.backend ?? []))];

  return {
    row: [
      task,
      ratio(alone, (record) => record.passed),
      String(aloneTokens ?? "n/a"),
      time(alone),
      ratio(bullpen, (record) => record.passed),
      String(bullpenTokens ?? "n/a"),
      time(bullpen),
      ratio(bullpen, (record) => record.bullpen?.delegated === true),
      ratio(bullpen, (record) => record.bullpen?.landed === true),
      workers.join(", ") || "none",
      aloneTokens === null || bullpenTokens === null
        ? "n/a"
        : savings(aloneTokens, bullpenTokens),
    ],
    alone: aloneTokens,
    bullpen: bullpenTokens,
    allPassed:
      alone.length > 0 && bullpen.length > 0 && records.every((record) => record.passed),
    avoided: median(
      bullpen.flatMap((record) =>
        record.bullpen?.landed ? [record.bullpen.est_avoided] : [],
      ),
    ),
  };
}

function total(label: string, tasks: TaskSummary[]): string {
  const measured = tasks.filter((task) => task.alone !== null && task.bullpen !== null);
  if (measured.length === 0) return `${label}: no measured pairs`;
  const alone = measured.reduce((sum, task) => sum + task.alone!, 0);
  const bullpen = measured.reduce((sum, task) => sum + task.bullpen!, 0);
  const noun = measured.length === 1 ? "task" : "tasks";
  return `${label} (${measured.length} ${noun}): alone ${alone}, Bullpen ${bullpen}, savings ${savings(alone, bullpen)}`;
}

export function renderTable(meta: RunMeta, records: RunRecord[]): string {
  const names = [...new Set(records.map((record) => record.task))].sort();
  const tasks = names.map((name) =>
    summarize(
      name,
      records.filter((record) => record.task === name),
    ),
  );
  const landed = tasks.filter((task) => task.alone !== null && task.avoided !== null);
  const avoided = landed.reduce((sum, task) => sum + task.avoided!, 0);
  const measuredAlone = landed.reduce((sum, task) => sum + task.alone!, 0);
  const passRate = (arm: RunRecord["arm"]): string =>
    ratio(
      records.filter((record) => record.arm === arm),
      (record) => record.passed,
    );

  const reused = records.filter((record) => record.reused).length;

  return [
    ...(meta.real ? [] : ["STAND-IN RUN: not a measurement", ""]),
    "# Bullpen eval results",
    "",
    `Model: ${meta.model} | Worker: ${meta.worker}${meta.flow ? ` | Flow: ${meta.flow}` : ""} | Repeats: ${meta.repeat} | Started: ${meta.started}`,
    `Effort: ${meta.effort} | Claude: ${meta.claude} | Budget: ${
      meta.max_budget_usd === null ? "none" : `$${meta.max_budget_usd}`
    }`,
    "",
    `| ${COLUMNS.join(" | ")} |`,
    `|${COLUMNS.map(() => "---").join("|")}|`,
    ...tasks.map((task) => `| ${task.row.join(" | ")} |`),
    "",
    total(
      "Both arms passed",
      tasks.filter((task) => task.allPassed),
    ),
    "",
    total("All measured", tasks),
    "",
    `Pass rate: alone ${passRate("alone")}, Bullpen ${passRate("bullpen")}`,
    "",
    `Calibration (measured alone tokens / ledger avoided estimate, landed tasks): ${
      avoided === 0 ? "n/a" : (measuredAlone / avoided).toFixed(2)
    }`,
    "",
    "Tokens are weighted orchestrator tokens: input + output + cache creation + cache read / 10.",
    "Task values are medians over measured repeats. With few repeats these numbers are noisy.",
    ...(reused > 0
      ? [
          `${reused} Claude-alone ${reused === 1 ? "run was" : "runs were"} reused from an earlier batch.`,
        ]
      : []),
    "",
  ].join("\n");
}
