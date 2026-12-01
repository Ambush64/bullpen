import { execFile, execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildPrompt, delegate, describeRun } from "../../src/commands/delegate.js";
import { land } from "../../src/commands/land.js";
import { status } from "../../src/commands/status.js";
import { inlineBrief } from "../../src/core/brief.js";
import { packageRoot } from "../../src/util/paths.js";
import { writeTestBackends } from "../helpers/backends.js";
import {
  cleanupRuns,
  makeRepo,
  makeTempDir,
  removeTempDir,
  writeBrief,
} from "../helpers/repo.js";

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
  await writeTestBackends(backends, [
    { id: "clean", behavior: "clean" },
    { id: "risky", behavior: "success" },
    { id: "broken", behavior: "badedit" },
  ]);
  process.env.BULLPEN_HOME = home;
  process.env.BULLPEN_BACKENDS_DIR = backends;
  repo = await makeRepo();
});

afterEach(async () => {
  await cleanupRuns(repo);
  for (const dir of [repo, home, backends]) await removeTempDir(dir);
  for (const name of ["BULLPEN_HOME", "BULLPEN_BACKENDS_DIR"]) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
});

const target = async (): Promise<string> => readFile(path.join(repo, "target.txt"), "utf8");

const goal = {
  goal: "Append a line to target.txt.",
  class: "tests",
  files: ["target.txt"],
  verify: "node verify.mjs",
};

function cli(...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [path.join(root, "dist", "cli.js"), ...args, "--repo", repo],
      { env: process.env, windowsHide: true },
      (error, stdout, stderr) => resolve({ code: error ? 1 : 0, stdout, stderr }),
    );
  });
}

describe("inline brief", () => {
  it("delegates without a brief file", async () => {
    const { report } = await delegate({ brief: inlineBrief(goal), backend: "clean", repo });

    expect(report.status).toBe("success");
    expect(report.files_changed).toEqual(["target.txt"]);
  });

  it("splits comma separated files and titles the run from the goal", () => {
    const parsed = inlineBrief({
      ...goal,
      goal: "Write tests: cover 'edges'.\nMore detail.",
      files: ["a.js,b.js", "test/"],
      private: true,
    });

    expect(parsed.brief.files).toEqual(["a.js", "b.js", "test/"]);
    expect(parsed.brief.title).toBe("Write tests: cover 'edges'.");
    expect(parsed.brief.privacy).toBe("private");
    expect(parsed.body).toContain("More detail.");
  });

  it("rejects an unknown class", () => {
    expect(() => inlineBrief({ ...goal, class: "poetry" })).toThrow(/class/);
  });

  it("lints it like a brief file", async () => {
    const leaky = inlineBrief({ ...goal, goal: `Use sk-${"a".repeat(24)} to log in.` });

    await expect(delegate({ brief: leaky, backend: "clean", repo })).rejects.toThrow(/secret/);
  });
});

// Verify only shows that written tests pass, not that they would catch anything.
describe("worker prompt", () => {
  it("asks test writers to cover every limit and error condition", () => {
    const prompt = buildPrompt(inlineBrief(goal));

    expect(prompt).toContain("just past each limit");
    expect(prompt).toContain("each error");
  });

  // Every risk is read by the orchestrator and stops an automatic land.
  it("asks for risks only when the reviewer must act", () => {
    expect(buildPrompt(inlineBrief(goal))).toContain("must act on before merging");
  });

  it("leaves that rule out of other classes", () => {
    expect(buildPrompt(inlineBrief({ ...goal, class: "docs" }))).not.toContain("just past");
  });
});

describe("changes outside the brief", () => {
  it("are reported as a risk", async () => {
    const brief = await writeBrief(repo, { files: ["docs/"] });

    const { report } = await delegate({ brief, backend: "clean", repo });

    expect(report.risks).toEqual(["changed files outside the brief: target.txt"]);
  });

  it("accepts files inside a listed directory or written as ./path", async () => {
    const brief = await writeBrief(repo, { files: ["./target.txt"] });

    const { report } = await delegate({ brief, backend: "clean", repo });

    expect(report.risks).toEqual(["none"]);
  });
});

describe("describeRun", () => {
  it("shows files, and leaves out empty risks and passing test output", async () => {
    const { report, reportPath } = await delegate({
      brief: inlineBrief(goal),
      backend: "clean",
      repo,
    });

    const text = describeRun(report, reportPath);

    expect(text).toContain("files: target.txt");
    expect(text).not.toContain("risks:");
    expect(text).not.toContain("verify failed");
  });

  it("shows real risks", async () => {
    const { report, reportPath } = await delegate({
      brief: inlineBrief(goal),
      backend: "risky",
      repo,
    });

    expect(describeRun(report, reportPath)).toContain("risks: No real model was called.");
  });

  it("shows the end of a failed verify", async () => {
    const { report, reportPath } = await delegate({
      brief: inlineBrief({ ...goal, verify: "node verify.mjs" }),
      backend: "broken",
      repo,
    });
    report.verify.tail = `${"old line\n".repeat(200)}the real error`;

    const text = describeRun(report, reportPath);

    expect(text).toContain("verify failed (exit 1)");
    expect(text).toContain("the real error");
    expect(text.length).toBeLessThan(2000);
  });
});

describe("land latest --if-clean", () => {
  it("lands the newest run when it has no risks", async () => {
    const { report } = await delegate({ brief: inlineBrief(goal), backend: "clean", repo });

    const result = await land("latest", { repo, ifClean: true });

    expect(result.branch).toBe(report.branch);
    expect(await target()).toContain("// fake edit");
  });

  it("leaves a run with risks for review", async () => {
    const { report } = await delegate({ brief: inlineBrief(goal), backend: "risky", repo });

    await expect(land("latest", { repo, ifClean: true })).rejects.toThrow(
      new RegExp(`No real model was called.*bullpen land ${report.run_id}`, "s"),
    );

    expect(await target()).toBe("initial\n");
    expect((await status({ repo }))[0]?.state).toBe("pending");
    await land(report.run_id, { repo });
    expect(await target()).toContain("// fake edit");
  });

  it("says there is nothing to land without any run", async () => {
    await expect(land("latest", { repo })).rejects.toThrow(/no runs/);
  });
});

describe("command line", () => {
  const inline = [
    "delegate",
    "--class",
    "tests",
    "--files",
    "target.txt",
    "--verify",
    "node verify.mjs",
    "--goal",
    "Append a line to target.txt.",
  ];

  it("delegates inline and lands the result", async () => {
    const delegated = await cli(...inline, "--backend", "clean");
    expect(delegated).toMatchObject({ code: 0 });
    expect(delegated.stdout).toContain("success");

    expect(await cli("land", "latest", "--if-clean")).toMatchObject({ code: 0 });
    expect(await target()).toContain("// fake edit");
  }, 60_000);

  it("suggests from the command line without touching the repository", async () => {
    const result = await cli("suggest", "Write", "tests,", "about", "200", "lines");

    expect(result).toMatchObject({ code: 0 });
    expect(result.stdout).toContain("Suggestion: delegate");
    expect(await status({ repo })).toEqual([]);
  });

  it.each([
    [["--review"], ["success", "review:success"]],
    [["--no-review"], ["success"]],
    [[], ["success"]],
  ])("with %j runs %j", async (flags, expected) => {
    const result = await cli(...inline, "--backend", "clean", ...flags);

    expect(result).toMatchObject({ code: 0 });
    const [run] = await status({ repo });
    expect(run?.report.attempts.map((attempt) => attempt.result)).toEqual(expected);
  }, 60_000);

  it("refuses --goal together with --brief", async () => {
    const brief = await writeBrief(repo);

    const result = await cli(...inline, "--brief", brief);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("either --brief or --goal");
  });

  it("names the options --goal still needs", async () => {
    const result = await cli("delegate", "--goal", "Do something.");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("--class, --files, --verify");
  });
});
