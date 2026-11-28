#!/usr/bin/env node
import { readFileSync } from "node:fs";
import path from "node:path";
import { Command } from "commander";
import { backends, formatBackendsTable } from "./commands/backends.js";
import { delegate, describeRun } from "./commands/delegate.js";
import { discard } from "./commands/discard.js";
import { land } from "./commands/land.js";
import { formatStatusTable, status } from "./commands/status.js";
import { packageRoot } from "./util/paths.js";

function version(): string {
  try {
    const raw = readFileSync(path.join(packageRoot(), "package.json"), "utf8");
    const parsed = JSON.parse(raw) as { version?: string };
    return parsed.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

async function guard(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    console.error(`bullpen: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

const program = new Command();

program
  .name("bullpen")
  .description("Delegate bounded coding tasks to cheaper agent CLIs in isolated git worktrees.")
  .version(version());

program
  .command("delegate")
  .description("run a brief on one backend inside a new git worktree")
  .requiredOption("--brief <file>", "path to the brief markdown file")
  .option("--backend <id>", "backend id from backends/*.yaml", "opencode")
  .option("--model <model>", "override the backend's default model")
  .option("--repo <dir>", "repository root (default: current directory)")
  .action((options: { brief: string; backend: string; model?: string; repo?: string }) =>
    guard(async () => {
      const result = await delegate({
        brief: options.brief,
        backend: options.backend,
        ...(options.model !== undefined ? { model: options.model } : {}),
        ...(options.repo !== undefined ? { repo: options.repo } : {}),
      });
      console.log(describeRun(result.report, result.reportPath));
      if (result.report.status !== "success") {
        process.exitCode = 1;
      }
    }),
  );

program
  .command("land <runId>")
  .description("merge a successful run's branch into the current branch and remove its worktree")
  .option("--repo <dir>", "repository root (default: current directory)")
  .action((runId: string, options: { repo?: string }) =>
    guard(async () => {
      const result = await land(runId, options.repo !== undefined ? { repo: options.repo } : {});
      console.log(
        result.alreadyLanded
          ? `run ${runId} is already landed`
          : `landed ${result.branch} into the current branch`,
      );
    }),
  );

program
  .command("discard <runId>")
  .description("remove a run's worktree and branch")
  .option("--repo <dir>", "repository root (default: current directory)")
  .action((runId: string, options: { repo?: string }) =>
    guard(async () => {
      await discard(runId, options.repo !== undefined ? { repo: options.repo } : {});
      console.log(`discarded run ${runId}`);
    }),
  );

program
  .command("status")
  .description("list runs in this repository and whether they are pending, landed or discarded")
  .option("--repo <dir>", "repository root (default: current directory)")
  .option("--json", "print machine-readable JSON")
  .action((options: { repo?: string; json?: boolean }) =>
    guard(async () => {
      const rows = await status(options.repo !== undefined ? { repo: options.repo } : {});
      if (options.json) {
        console.log(
          JSON.stringify(
            rows.map((row) => ({ ...row.report, state: row.state })),
            null,
            2,
          ),
        );
        return;
      }
      console.log(formatStatusTable(rows));
    }),
  );

program
  .command("backends")
  .description("list installed backend definitions")
  .option("--json", "print machine-readable JSON")
  .action((options: { json?: boolean }) =>
    guard(async () => {
      const entries = await backends();
      if (options.json) {
        console.log(JSON.stringify(entries, null, 2));
        return;
      }
      console.log(formatBackendsTable(entries));
    }),
  );

await program.parseAsync(process.argv);
