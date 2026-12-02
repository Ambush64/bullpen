#!/usr/bin/env node
import { readFileSync } from "node:fs";
import path from "node:path";
import { Command, Option } from "commander";
import { backends, formatBackendsTable } from "./commands/backends.js";
import {
  delegate,
  delegateMany,
  describeRun,
  MAX_PARALLEL,
  type DelegateManyResult,
} from "./commands/delegate.js";
import { discard } from "./commands/discard.js";
import { doctor, formatDoctorQuiet, formatDoctorTable } from "./commands/doctor.js";
import { land } from "./commands/land.js";
import { mark } from "./commands/mark.js";
import { formatInit, init, type InitTarget } from "./commands/init.js";
import { formatMode, getMode, setMode, type ModeValue } from "./commands/mode.js";
import { formatReportTable, report } from "./commands/report.js";
import { revise } from "./commands/revise.js";
import { DEFAULT_WAIT_SECONDS, waitForRun } from "./commands/wait.js";
import { finishJob, runningJobs, startJob } from "./core/jobs.js";
import { lintBrief, parseBriefFile } from "./core/brief.js";
import { excludeBullpenDir, makeRunId, resolveRepoRoot } from "./core/workspace.js";
import { runAndLand } from "./commands/run.js";
import { formatStatusTable, status } from "./commands/status.js";
import { formatSuggestion, suggest } from "./commands/suggest.js";
import { inlineBrief, type ParsedBrief } from "./core/brief.js";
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

function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
}

const SESSION_HELP = "Claude session file for token capture (default: current session)";

function printDelegateResults(results: DelegateManyResult[]): void {
  for (const result of results) {
    if (result.error !== undefined) {
      console.error(`bullpen: ${result.brief}: ${result.error}`);
      process.exitCode = 1;
      continue;
    }
    if (result.report && result.reportPath) {
      console.log(describeRun(result.report, result.reportPath));
      if (result.report.status !== "success") {
        process.exitCode = 1;
      }
    }
  }
}

interface BriefFlags {
  brief: string[];
  goal?: string;
  class?: string;
  files: string[];
  verify?: string;
  private?: boolean;
}

function briefsFrom(options: BriefFlags): Array<string | ParsedBrief> {
  if (options.goal === undefined) {
    if (options.brief.length === 0) {
      throw new Error("at least one --brief is required, or --goal");
    }
    return options.brief;
  }
  if (options.brief.length > 0) {
    throw new Error("use either --brief or --goal, not both");
  }
  const { goal, files, verify } = options;
  const taskClass = options.class;
  const missing = [
    ...(taskClass === undefined ? ["--class"] : []),
    ...(files.length === 0 ? ["--files"] : []),
    ...(verify === undefined ? ["--verify"] : []),
  ];
  if (taskClass === undefined || verify === undefined || missing.length > 0) {
    throw new Error(`--goal also needs ${missing.join(", ")}`);
  }
  return [
    inlineBrief({
      goal,
      class: taskClass,
      files,
      verify,
      ...(options.private ? { private: true } : {}),
    }),
  ];
}

interface TaskFlags extends BriefFlags {
  backend: string;
  model?: string;
  repo?: string;
  session?: string;
  review?: boolean;
}

/**
 * Checks the task here, where the caller sees the error, then repeats this
 * command in a detached process under a run id chosen now.
 */
async function startInBackground(
  briefs: Array<string | ParsedBrief>,
  repo: string | undefined,
): Promise<void> {
  const [brief, ...more] = briefs;
  if (brief === undefined || more.length > 0) {
    throw new Error("--background takes one task");
  }
  const parsed = typeof brief === "string" ? await parseBriefFile(brief) : brief;
  const issues = lintBrief(parsed);
  if (issues.length > 0) throw new Error(`brief rejected:\n- ${issues.join("\n- ")}`);

  const repoRoot = await resolveRepoRoot(repo ?? process.cwd());
  await excludeBullpenDir(repoRoot);
  const runId = makeRunId();
  const args = process.argv.slice(1).filter((arg) => arg !== "--background");
  await startJob(repoRoot, runId, [...args, "--run-id", runId]);
  console.log(`run ${runId} started in the background`);
  console.log(`bullpen wait ${runId}    (add --land to land it if clean)`);
}

/** The options `delegate` and `run` share. */
function taskOptions(command: Command): Command {
  return command
    .option(
      "--brief <file>",
      "path to a brief markdown file (repeatable)",
      collect,
      [] as string[],
    )
    .option("--goal <text>", "describe the task here instead of writing a brief file")
    .option("--class <class>", "with --goal: task class, such as tests or docs")
    .option(
      "--files <paths>",
      "with --goal: paths the worker may change (comma separated, repeatable)",
      collect,
      [] as string[],
    )
    .option("--verify <command>", "with --goal: command that proves the work")
    .option("--private", "skip backends that may train on data")
    .option("--review", "tests: give the worker a second pass to add missing tests (slow)")
    .option("--no-review", "no second pass (the default)")
    .option("--backend <id>", "backend id, or auto to use the router chain", "auto")
    .option("--model <model>", "override the backend's default model")
    .option("--repo <dir>", "repository root (default: current directory)")
    .option("--session <jsonl>", SESSION_HELP);
}

function commonOptions(options: TaskFlags) {
  return {
    ...(options.private ? { private: true } : {}),
    ...(options.review !== undefined ? { review: options.review } : {}),
    backend: options.backend,
    ...(options.model !== undefined ? { model: options.model } : {}),
    ...(options.repo !== undefined ? { repo: options.repo } : {}),
    ...(options.session !== undefined ? { session: options.session } : {}),
  };
}

const program = new Command();

program
  .name("bullpen")
  .description("Delegate bounded coding tasks to cheaper agent CLIs in isolated git worktrees.")
  .version(version());

program
  .command("mark")
  .description("start counting this session's tokens for the brief you are about to write")
  .option("--session <jsonl>", SESSION_HELP)
  .action((options: { session?: string }) =>
    guard(async () => {
      console.log(await mark(options));
    }),
  );

taskOptions(
  program
    .command("delegate")
    .description("run one or more briefs on a backend inside a new git worktree"),
)
  .option("--parallel <n>", `run up to N briefs concurrently (max ${MAX_PARALLEL})`, "1")
  .option("--background", "return at once; follow with `bullpen wait`")
  .addOption(new Option("--run-id <id>").hideHelp())
  .action((options: TaskFlags & { parallel: string; background?: boolean; runId?: string }) =>
    guard(async () => {
      if (options.background) {
        const { brief, goal } = options;
        if (goal === undefined && brief.length > 1) {
          throw new Error("--background takes one task");
        }
        await startInBackground(briefsFrom(options), options.repo);
        return;
      }
      const briefs = briefsFrom(options);

      if (options.runId !== undefined) {
        const [only] = briefs;
        if (only === undefined) throw new Error("no task to run");
        const repoRoot = await resolveRepoRoot(options.repo ?? process.cwd());
        try {
          const result = await delegate({
            brief: only,
            runId: options.runId,
            ...commonOptions(options),
          });
          console.log(describeRun(result.report, result.reportPath));
        } finally {
          await finishJob(repoRoot, options.runId);
        }
        return;
      }

      const parallel = Number.parseInt(options.parallel, 10);
      if (!Number.isInteger(parallel) || parallel < 1) {
        throw new Error("--parallel must be a positive integer");
      }
      if (parallel > MAX_PARALLEL) {
        throw new Error(`--parallel is capped at ${MAX_PARALLEL}`);
      }

      const results = await delegateMany({ briefs, ...commonOptions(options), parallel });
      printDelegateResults(results);
    }),
  );

taskOptions(
  program
    .command("run")
    .description("delegate one task and land it if it succeeds without risks"),
).action((options: TaskFlags) =>
  guard(async () => {
    const [brief, ...more] = briefsFrom(options);
    if (brief === undefined || more.length > 0) {
      throw new Error("run takes one task; use delegate for several briefs");
    }

    const result = await runAndLand({ brief, ...commonOptions(options) });
    console.log(describeRun(result.report, result.reportPath));
    if (result.landed) {
      console.log(`landed ${result.branch} into the current branch`);
      return;
    }
    console.log(result.reason ?? `not landed: the run ended with ${result.report.status}`);
    process.exitCode = 1;
  }),
);

program
  .command("wait <runId>")
  .description("wait for a background run and show its result (exit 2 if still running)")
  .option("--timeout <seconds>", "how long to wait", String(DEFAULT_WAIT_SECONDS))
  .option("--land", "land the run if it succeeded without risks")
  .option("--repo <dir>", "repository root (default: current directory)")
  .option("--session <jsonl>", SESSION_HELP)
  .action(
    (
      runId: string,
      options: { timeout: string; land?: boolean; repo?: string; session?: string },
    ) =>
      guard(async () => {
        const timeoutSec = Number(options.timeout);
        if (!(timeoutSec >= 0)) throw new Error("--timeout must be a number of seconds");
        const repo = options.repo !== undefined ? { repo: options.repo } : {};
        const result = await waitForRun(runId, { ...repo, timeoutSec });
        if (result.running) {
          console.log(
            `run ${runId} is still running after ${result.seconds}s; run \`bullpen wait ${runId}\` again`,
          );
          process.exitCode = 2;
          return;
        }
        console.log(describeRun(result.report, result.reportPath));
        if (result.report.status !== "success") {
          process.exitCode = 1;
          return;
        }
        if (options.land) {
          const landing = await land(runId, {
            ...repo,
            ifClean: true,
            ...(options.session !== undefined ? { session: options.session } : {}),
          });
          console.log(`landed ${landing.branch} into the current branch`);
        }
      }),
  );

program
  .command("suggest [task...]")
  .description("say whether a task is worth delegating (local rules, no model call)")
  .option("--file <md>", "a Markdown prompt or brief describing the task")
  .option("--class <class>", "task class, if the text does not make it clear")
  .option("--files <paths>", "files the task concerns (comma separated, repeatable)", collect, [])
  .option("--repo <dir>", "repository root (default: current directory)")
  .option("--json", "print machine-readable JSON")
  .action(
    (
      task: string[],
      options: { file?: string; class?: string; files: string[]; repo?: string; json?: boolean },
    ) =>
      guard(async () => {
        const suggestion = await suggest({
          ...(task.length > 0 ? { task: task.join(" ") } : {}),
          ...(options.file !== undefined ? { file: options.file } : {}),
          ...(options.class !== undefined ? { class: options.class } : {}),
          ...(options.files.length > 0 ? { files: options.files } : {}),
          ...(options.repo !== undefined ? { repo: options.repo } : {}),
        });
        console.log(
          options.json ? JSON.stringify(suggestion, null, 2) : formatSuggestion(suggestion),
        );
      }),
  );

program
  .command("doctor")
  .description("check installed backends, auth probes and cooldowns (cached for 10 minutes)")
  .option("--quiet", "print only problems, or one healthy line")
  .option("--json", "print machine-readable JSON")
  .option("--refresh", "ignore the 10-minute cache")
  .option("--reset", "clear cooldown/unhealthy state before checking")
  .action((options: { quiet?: boolean; json?: boolean; refresh?: boolean; reset?: boolean }) =>
    guard(async () => {
      const report = await doctor({
        ...(options.quiet !== undefined ? { quiet: options.quiet } : {}),
        ...(options.json !== undefined ? { json: options.json } : {}),
        ...(options.refresh !== undefined ? { refresh: options.refresh } : {}),
        ...(options.reset !== undefined ? { reset: options.reset } : {}),
      });

      if (options.json) {
        console.log(JSON.stringify(report, null, 2));
        return;
      }
      if (options.quiet) {
        console.log(formatDoctorQuiet(report));
        return;
      }
      console.log(formatDoctorTable(report));
      if (report.cached) {
        console.log("\n(cached; use --refresh to re-check)");
      }
    }),
  );

program
  .command("mode <action>")
  .description("turn Bullpen mode on/off or show its effective value")
  .option("--repo <dir>", "use a repository-local mode file instead of the global one")
  .action((action: string, options: { repo?: string }) =>
    guard(async () => {
      if (action === "status") {
        const current = await getMode({
          ...(options.repo !== undefined ? { repo: options.repo } : {}),
          detectRepo: options.repo === undefined,
        });
        console.log(formatMode(current));
        return;
      }
      if (action !== "on" && action !== "off") {
        throw new Error(`mode action must be one of on, off, status (got "${action}")`);
      }
      const current = await setMode(action as ModeValue, {
        ...(options.repo !== undefined ? { repo: options.repo } : {}),
      });
      console.log(formatMode(current));
    }),
  );

program
  .command("init")
  .description("install the Bullpen skill and commands into a repository")
  .option("--claude", "install .claude skill, slash command and hook file")
  .option("--codex", "install .codex skill and an AGENTS.md block")
  .option("--opencode", "install .opencode skill and an AGENTS.md block")
  .option("--repo <dir>", "repository root (default: current directory)")
  .option("--force", "overwrite existing files and the AGENTS.md block")
  .action(
    (options: {
      claude?: boolean;
      codex?: boolean;
      opencode?: boolean;
      repo?: string;
      force?: boolean;
    }) =>
      guard(async () => {
        const targets: InitTarget[] = [];
        if (options.claude) targets.push("claude");
        if (options.codex) targets.push("codex");
        if (options.opencode) targets.push("opencode");
        if (targets.length !== 1) {
          throw new Error("choose exactly one of --claude, --codex or --opencode");
        }

        const result = await init({
          target: targets[0] as InitTarget,
          ...(options.repo !== undefined ? { repo: options.repo } : {}),
          ...(options.force !== undefined ? { force: options.force } : {}),
        });
        console.log(formatInit(result));
      }),
  );

program
  .command("land <runId>")
  .description("merge a successful run's branch into the current branch and remove its worktree")
  .option("--repo <dir>", "repository root (default: current directory)")
  .option("--session <jsonl>", SESSION_HELP)
  .option("--if-clean", "land only if the run reports no risks")
  .option("--onto-current", "land on the checked-out branch even if the run started elsewhere")
  .action(
    (
      runId: string,
      options: { repo?: string; session?: string; ifClean?: boolean; ontoCurrent?: boolean },
    ) =>
      guard(async () => {
        const result = await land(runId, options);
        console.log(
          result.alreadyLanded
            ? `${result.branch} is already landed`
            : `landed ${result.branch} into the current branch`,
        );
      }),
  );

program
  .command("revise <runId>")
  .description("send review feedback to the run's worker before landing (or `latest`)")
  .requiredOption("--feedback <text>", "what the worker should change")
  .option("--repo <dir>", "repository root (default: current directory)")
  .action((runId: string, options: { feedback: string; repo?: string }) =>
    guard(async () => {
      const result = await revise(runId, options);
      console.log(describeRun(result.report, result.reportPath));
      if (result.report.status !== "success") {
        process.exitCode = 1;
      }
    }),
  );

program
  .command("discard <runId>")
  .description("remove a run's worktree and branch")
  .option("--repo <dir>", "repository root (default: current directory)")
  .option("--session <jsonl>", SESSION_HELP)
  .action((runId: string, options: { repo?: string; session?: string }) =>
    guard(async () => {
      await discard(runId, options);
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
      const repoRoot = await resolveRepoRoot(options.repo ?? process.cwd());
      for (const job of await runningJobs(repoRoot)) {
        console.log(`running: ${job.runId} (started ${job.started})`);
      }
    }),
  );

program
  .command("report")
  .description("summarize ledger runs, success rates and estimated token savings")
  .option("--since <window>", "limit to all, 30m, 24h, 7d, 2w, or an ISO date", "all")
  .option("--repo <dir>", "only runs from this repository")
  .option("--json", "print machine-readable JSON")
  .action((options: { since: string; repo?: string; json?: boolean }) =>
    guard(async () => {
      const summary = await report({
        since: options.since,
        ...(options.repo !== undefined ? { repo: options.repo } : {}),
      });
      if (options.json) {
        console.log(JSON.stringify(summary, null, 2));
        return;
      }
      console.log(formatReportTable(summary));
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
