import { execFile, execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { discard } from "../../src/commands/discard.js";
import { status } from "../../src/commands/status.js";
import { waitForRun } from "../../src/commands/wait.js";
import { packageRoot } from "../../src/util/paths.js";
import { writeTestBackends } from "../helpers/backends.js";
import { cleanupRuns, makeRepo, makeTempDir, removeTempDir } from "../helpers/repo.js";

const root = packageRoot();
const saved = { ...process.env };
let repo: string;
let home: string;
let backends: string;

beforeAll(() => {
  execFileSync(
    process.execPath,
    [path.join(root, "node_modules", "typescript", "bin", "tsc"), "-p", "tsconfig.json"],
    { cwd: root },
  );
}, 120_000);

beforeEach(async () => {
  home = await makeTempDir("bullpen-home-");
  backends = await makeTempDir("bullpen-backends-");
  await writeTestBackends(
    backends,
    ["clean", "success", "slow", "badedit"].map((id) => ({ id, behavior: id })),
  );
  process.env.BULLPEN_HOME = home;
  process.env.BULLPEN_BACKENDS_DIR = backends;
  repo = await makeRepo();
});

afterEach(async () => {
  // A background worker may still hold the worktree for a moment.
  await new Promise((resolve) => setTimeout(resolve, 300));
  await cleanupRuns(repo);
  for (const dir of [repo, home, backends]) await removeTempDir(dir);
  for (const name of ["BULLPEN_HOME", "BULLPEN_BACKENDS_DIR"]) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
});

function cli(...args: string[]): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [path.join(root, "dist", "cli.js"), ...args, "--repo", repo],
      { env: process.env, windowsHide: true },
      (error, stdout, stderr) =>
        resolve({
          code: typeof error?.code === "number" ? error.code : error ? 1 : 0,
          output: stdout + stderr,
        }),
    );
  });
}

const task = (backend: string): string[] => [
  "delegate",
  "--class",
  "docs",
  "--files",
  "target.txt",
  "--verify",
  "node verify.mjs",
  "--goal",
  "Append a line to target.txt.",
  "--backend",
  backend,
  "--background",
];

async function startRun(backend: string): Promise<string> {
  const result = await cli(...task(backend));
  expect(result).toMatchObject({ code: 0 });
  const id = /run (\S+) started/.exec(result.output)?.[1];
  expect(id).toBeDefined();
  return id!;
}

const text = async (): Promise<string> => readFile(path.join(repo, "target.txt"), "utf8");

describe("background runs", () => {
  it("returns at once, then wait reports the result", async () => {
    const runId = await startRun("clean");

    const result = await cli("wait", runId);

    expect(result.code).toBe(0);
    expect(result.output).toContain(`run ${runId}: success`);
    expect(await text()).toBe("initial\n");
  }, 90_000);

  it("lands the finished run when asked", async () => {
    const runId = await startRun("clean");

    const result = await cli("wait", runId, "--land");

    expect(result.output).toContain("landed bullpen/");
    expect(await text()).toContain("// fake edit");
  }, 90_000);

  it.each([
    ["success", /has risks/],
    ["badedit", /failed_verify/],
  ])("does not land a %s run", async (backend, message) => {
    const runId = await startRun(backend);

    const result = await cli("wait", runId, "--land");

    expect(result.code).toBe(1);
    expect(result.output).toMatch(message);
    expect(await text()).toBe("initial\n");
  }, 90_000);

  it("says a run is still going, and protects it from discard", async () => {
    const runId = await startRun("slow");

    const waited = await cli("wait", runId, "--timeout", "1");
    expect(waited.code).toBe(2);
    expect(waited.output).toContain("still running");
    expect((await cli("status")).output).toMatch(new RegExp(`running[\\s\\S]*${runId}`));
    await expect(discard(runId, { repo })).rejects.toThrow(/still running/);

    expect((await cli("wait", runId)).code).toBe(0);
    expect((await status({ repo }))[0]?.report.run_id).toBe(runId);
  }, 90_000);

  it("shows a bad brief at once instead of starting", async () => {
    const args = task("clean");
    args[args.indexOf("Append a line to target.txt.")] = `Use sk-${"a".repeat(24)}`;

    const result = await cli(...args);

    expect(result.code).toBe(1);
    expect(result.output).toContain("secret");
    expect(await status({ repo })).toEqual([]);
  }, 60_000);

  it("explains a run that died without a report", async () => {
    const runId = "2026-01-01T00-00-00Z-dead";
    const dir = path.join(repo, ".bullpen", "runs", runId);
    await mkdir(dir, { recursive: true });
    // No process can have this id.
    await writeFile(path.join(dir, "job.json"), JSON.stringify({ pid: 2 ** 30, started: "" }));
    await writeFile(path.join(dir, "job.log"), "bullpen: backend nope is unknown\n");

    await expect(waitForRun(runId, { repo })).rejects.toThrow(
      /stopped without a report[\s\S]*backend nope/,
    );
  });

  it("knows nothing of a run that never was", async () => {
    await expect(waitForRun("nope", { repo })).rejects.toThrow(/no run nope/);
  });

  it("refuses several briefs", async () => {
    const result = await cli("delegate", "--brief", "a.md", "--brief", "b.md", "--background");

    expect(result.output).toContain("one task");
  });
});
