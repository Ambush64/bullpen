import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { claudeVersion, resolveClaude } from "./lib/claude.js";
import { instructionFiles } from "./lib/isolation.js";
import { projectRoot } from "./lib/paths.js";
import { openResults } from "./lib/results.js";
import { reusableAlone, taskInputs } from "./lib/reuse.js";
import { runArm } from "./lib/run.js";
import { renderTable } from "./lib/table.js";
import { loadTasks, type Arm } from "./lib/tasks.js";
import { armEnv } from "./lib/workspace.js";

const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

const USAGE = `usage: npm run eval -- (--real --model <name> | --claude <stand-in.mjs>) [options]
  --claude <path>        Claude executable (default with --real: the desktop app's, else PATH)
  --model <name>         model for both arms
  --effort <level>       low, medium, high, xhigh or max (default: medium)
  --worker <backend>     Bullpen worker backend (default: auto)
  --flow <name>          direct, or review: Claude checks the work before landing
  --tasks <id,id>        subset of tasks (default: all)
  --repeat <n>           repeats per task (default: 1)
  --out <dir>            new results directory (default: evals/results/<time>)
  --resume <dir>         continue an interrupted results directory
  --reuse-alone <dir>    take Claude-alone runs from earlier results (repeatable)
  --max-budget-usd <n>   passed to Claude
  --keep                 keep the run directories
  --work-dir <dir>       where run directories are made (default: the temp directory)`;

function positive(value: string, name: string, integer: boolean): number {
  const number = Number(value);
  if (!(number > 0) || (integer && !Number.isInteger(number))) {
    throw new Error(`${name} must be a positive ${integer ? "integer" : "number"}`);
  }
  return number;
}

async function evaluate(argv: string[], env: NodeJS.ProcessEnv): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: {
      real: { type: "boolean", default: false },
      claude: { type: "string" },
      model: { type: "string" },
      effort: { type: "string", default: "medium" },
      worker: { type: "string", default: "auto" },
      flow: { type: "string", default: "direct" },
      tasks: { type: "string" },
      repeat: { type: "string", default: "1" },
      out: { type: "string" },
      resume: { type: "string" },
      "reuse-alone": { type: "string", multiple: true },
      keep: { type: "boolean", default: false },
      "work-dir": { type: "string" },
      "max-budget-usd": { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return;
  }

  const claude = resolveClaude({
    real: values.real,
    ...(values.claude !== undefined ? { claude: values.claude } : {}),
    env,
  });
  if (values.real && values.model === undefined) {
    throw new Error("--model is required with --real, so both arms use a known model");
  }
  if (values.out !== undefined && values.resume !== undefined) {
    throw new Error("use either --out or --resume, not both");
  }
  if (!EFFORTS.includes(values.effort)) {
    throw new Error(`--effort must be one of ${EFFORTS.join(", ")}`);
  }
  if (values.flow !== "direct" && values.flow !== "review") {
    throw new Error("--flow must be direct or review");
  }
  const flow = values.flow === "review" ? ("review" as const) : ("direct" as const);
  const repeat = positive(values.repeat, "--repeat", true);
  const budget =
    values["max-budget-usd"] === undefined
      ? undefined
      : positive(values["max-budget-usd"], "--max-budget-usd", false);

  const root = projectRoot();
  const cliPath = path.join(root, "dist", "cli.js");
  if (!existsSync(cliPath)) throw new Error("build Bullpen first: npm run build");
  const tasks = await loadTasks(
    path.join(root, "evals", "tasks"),
    values.tasks?.split(",").map((id) => id.trim()),
  );

  const version = values.real ? await claudeVersion(claude, armEnv(env)) : "stand-in";
  const workDir = path.resolve(values["work-dir"] ?? os.tmpdir());
  await mkdir(workDir, { recursive: true });
  const inherited = values.real ? instructionFiles(await realpath(workDir)) : [];
  if (inherited.length > 0) {
    throw new Error(
      `runs in ${workDir} would load ${inherited.join(", ")}; choose a --work-dir with no instruction files above it`,
    );
  }
  const started = new Date().toISOString();
  const dir = path.resolve(
    values.resume ?? values.out ?? path.join(root, "evals", "results", started.replace(/[:.]/g, "-")),
  );
  const meta = {
    model: values.model ?? "stand-in",
    worker: values.worker,
    ...(flow === "review" ? { flow } : {}),
    repeat,
    real: values.real,
    effort: values.effort,
    claude: version,
    max_budget_usd: budget ?? null,
    started,
  };
  const fixtureDir = path.join(root, "evals", "fixture-repo");
  const inputs = new Map<string, string>();
  for (const task of tasks) inputs.set(task.id, await taskInputs(task, fixtureDir));
  // Checked before anything is written, so a refusal leaves no results behind.
  const reusable = await reusableAlone(
    (values["reuse-alone"] ?? []).map((entry) => path.resolve(entry)),
    meta,
    tasks.map((task) => ({ id: task.id, inputs: inputs.get(task.id)! })),
  );

  const results = await openResults(dir, meta, values.resume !== undefined);
  const has = (task: string, arm: Arm, round: number): boolean =>
    results.records.some(
      (record) => record.task === task && record.arm === arm && record.repeat === round,
    );
  for (const note of reusable.notes) console.log(note);
  const copied = reusable.records.filter((record) => !has(record.task, "alone", record.repeat));
  for (const record of copied) await results.append(record);
  if (copied.length > 0) {
    console.log(`reusing ${copied.length} saved Claude-alone run${copied.length === 1 ? "" : "s"}`);
  }

  const planned = tasks.flatMap((task, index) =>
    Array.from({ length: repeat }, (_, offset) => {
      const round = offset + 1;
      // Alternate which arm goes first, so neither always runs on a cold cache.
      const arms: Arm[] =
        (index + round) % 2 === 0 ? ["alone", "bullpen"] : ["bullpen", "alone"];
      return arms.map((arm) => ({ task, arm, round }));
    }).flat(),
  );
  const pending = planned.filter(({ task, arm, round }) => !has(task.id, arm, round));

  if (values.real) {
    console.log(`about to start ${pending.length} Claude sessions; this spends your quota`);
  }
  const tablePath = path.join(dir, "table.md");
  const writeTable = (): Promise<void> =>
    writeFile(tablePath, renderTable(results.meta, results.records), "utf8");

  // A stand-in must neither write to nor read the real Claude directory.
  const scratch = values.real
    ? undefined
    : await mkdtemp(path.join(os.tmpdir(), "bullpen-eval-standin-"));
  const runEnv = scratch === undefined ? env : { ...env, CLAUDE_CONFIG_DIR: scratch };

  for (const { task, arm, round } of pending) {
    const record = await runArm(task, arm, {
      claude,
      worker: values.worker,
      flow,
      repeat: round,
      effort: values.effort,
      ...(values.model !== undefined ? { model: values.model } : {}),
      ...(budget !== undefined ? { maxBudgetUsd: budget } : {}),
      keep: values.keep,
      tmpDir: workDir,
      fixtureDir,
      cliPath,
      env: runEnv,
    });
    await results.append({ ...record, inputs: inputs.get(task.id)! });
    await writeTable();
    console.log(
      `${task.id} ${arm} #${round}: ${record.passed ? "passed" : "failed"}, ` +
        `${record.tokens ?? "unmeasured"} tokens, ${record.wall_sec}s` +
        (record.reason ? ` (${record.reason})` : "") +
        (record.kept ? ` [${record.kept}]` : ""),
    );
  }
  await writeTable();
  if (scratch !== undefined) await rm(scratch, { recursive: true, force: true });
  console.log(`table: ${tablePath}`);
}

export async function main(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  try {
    await evaluate(argv, env);
    return 0;
  } catch (error) {
    console.error(`eval: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
