import { execFile, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { delegate } from "../../src/commands/delegate.js";
import { land } from "../../src/commands/land.js";
import { status } from "../../src/commands/status.js";
import { inlineBrief } from "../../src/core/brief.js";
import { parseJson } from "../../src/core/parsers/json.js";
import { collectRisks } from "../../src/core/parsers/index.js";
import { packageRoot } from "../../src/util/paths.js";
import { writeTestBackends } from "../helpers/backends.js";
import { cleanupRuns, makeRepo, makeTempDir, removeTempDir, run } from "../helpers/repo.js";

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
    ["clean", "silent", "success", "badedit"].map((id) => ({ id, behavior: id })),
  );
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

const git = (...args: string[]) => run("git", args, repo);
const text = async (file: string): Promise<string> =>
  (await readFile(path.join(repo, file), "utf8")).replace(/\r\n/g, "\n");

async function commitFile(file: string, content: string): Promise<void> {
  await writeFile(path.join(repo, file), content);
  await git("add", "-A");
  await git("commit", "-m", `change ${file}`);
}

const start = async (backend = "clean") =>
  (
    await delegate({
      brief: inlineBrief({
        goal: "Append a line to target.txt.",
        class: "docs",
        files: ["target.txt"],
        verify: "node verify.mjs",
      }),
      backend,
      repo,
    })
  ).report;

/** Passes on either side alone, fails once both are combined. */
const CLASHING_VERIFY = `import { existsSync, readFileSync } from "node:fs";
const edited = readFileSync("target.txt", "utf8").includes("fake edit");
process.exit(edited && existsSync("flag.txt") ? 1 : 0);
`;

describe("verify on the merged result", () => {
  it("refuses work that only passed before the branch moved on", async () => {
    await commitFile("verify.mjs", CLASHING_VERIFY);
    const report = await start();
    await commitFile("flag.txt", "new\n");

    await expect(land(report.run_id, { repo })).rejects.toThrow(
      /verify failed on the merged result/,
    );

    expect(await text("target.txt")).toBe("initial\n");
    expect((await status({ repo }))[0]?.state).toBe("pending");
    expect(await git("worktree", "list")).not.toContain("-merge");
    expect(await git("status", "--porcelain")).toBe("");
  });

  it("lands when the combined result still passes", async () => {
    const report = await start();
    await commitFile("other.txt", "unrelated\n");

    await land(report.run_id, { repo });

    expect(await text("target.txt")).toContain("// fake edit");
    expect(existsSync(path.join(repo, ".bullpen", "wt", `${report.run_id}-merge`))).toBe(false);
  });

  it("reports a conflict without starting a merge in the repository", async () => {
    const report = await start();
    await commitFile("target.txt", "changed meanwhile\n");

    await expect(land(report.run_id, { repo })).rejects.toThrow(/conflicts/);

    expect(existsSync(path.join(repo, ".git", "MERGE_HEAD"))).toBe(false);
    expect(await text("target.txt")).toBe("changed meanwhile\n");
  });
});

describe("a worker without a risk list", () => {
  it("is not treated as clean", async () => {
    const report = await start("silent");

    expect(report.risks).toEqual([]);
    await expect(land(report.run_id, { repo, ifClean: true })).rejects.toThrow(/no risk list/);
    await land(report.run_id, { repo });
  });

  it("is not assumed for a JSON worker that writes its risks in the answer", () => {
    const events = parseJson(
      JSON.stringify({ result: "## Summary\nDone.\n## Risks\n- Touches billing.\n" }),
    );

    expect(collectRisks(events)).toEqual(["Touches billing."]);
  });
});

describe("land latest", () => {
  it("refuses to guess between several waiting runs", async () => {
    const first = await start();
    const second = await start();

    await expect(land("latest", { repo })).rejects.toThrow(
      new RegExp(`${first.run_id}[\\s\\S]*|${second.run_id}`),
    );
    await expect(land("latest", { repo })).rejects.toThrow(/name the run/);
    expect(await text("target.txt")).toBe("initial\n");
  });
});

describe("bullpen run", () => {
  function cli(backend: string): Promise<{ code: number; output: string }> {
    const args = [
      "run",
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
      "--repo",
      repo,
    ];
    return new Promise((resolve) => {
      execFile(
        process.execPath,
        [path.join(root, "dist", "cli.js"), ...args],
        { env: process.env, windowsHide: true },
        (error, stdout, stderr) => resolve({ code: error ? 1 : 0, output: stdout + stderr }),
      );
    });
  }

  it("delegates and lands that very run", async () => {
    await start("clean"); // Another run waiting must not be confused with it.

    const result = await cli("clean");

    expect(result).toMatchObject({ code: 0 });
    expect(result.output).toContain("landed bullpen/");
    const states = (await status({ repo })).map((row) => row.state).sort();
    expect(states).toEqual(["landed", "pending"]);
  }, 60_000);

  it.each([
    ["success", /not landed because it has risks/],
    ["silent", /no risk list/],
    ["badedit", /failed_verify/],
  ])("leaves a %s run for review", async (backend, message) => {
    const result = await cli(backend);

    expect(result.code).toBe(1);
    expect(result.output).toMatch(message);
    expect(await text("target.txt")).toBe("initial\n");
  }, 60_000);
});
