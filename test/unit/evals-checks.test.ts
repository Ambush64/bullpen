import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadTasks, type EvalTask } from "../../evals/lib/tasks.js";
import { projectRoot } from "../../evals/lib/paths.js";
import { makeTempDir, removeTempDir } from "../helpers/repo.js";

const FIXTURE = path.join(projectRoot(), "evals", "fixture-repo");
const TASKS = path.join(projectRoot(), "evals", "tasks");
const tasks = existsSync(TASKS) ? await loadTasks(TASKS) : [];

let dir: string;

beforeEach(async () => {
  dir = await makeTempDir("bullpen evals check ");
});

afterEach(async () => {
  await removeTempDir(dir);
});

interface Outcome {
  code: number;
  stderr: string;
}

function node(args: string[], cwd: string): Promise<Outcome> {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return new Promise((resolve) => {
    execFile(process.execPath, args, { cwd, env, windowsHide: true }, (error, _out, stderr) => {
      resolve({ code: error ? 1 : 0, stderr });
    });
  });
}

async function prepare(task: EvalTask): Promise<void> {
  await cp(FIXTURE, dir, { recursive: true });
  const overlay = path.join(task.dir, "files");
  if (existsSync(overlay)) await cp(overlay, dir, { recursive: true });
}

async function solve(task: EvalTask): Promise<void> {
  await cp(path.join(task.dir, "solution"), dir, { recursive: true });
}

function check(task: EvalTask): Promise<Outcome> {
  return node([path.join(task.dir, "check.mjs")], dir);
}

function byId(id: string): EvalTask {
  const task = tasks.find((entry) => entry.id === id);
  if (!task) throw new Error(`no task ${id}`);
  return task;
}

async function snapshot(root: string): Promise<string> {
  const hash = createHash("sha256");
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort();
  for (const file of files) hash.update(file).update(await readFile(file));
  return hash.digest("hex");
}

describe("eval tasks", () => {
  it("ships the five tests, two refactor, two bugfix, one migration, one docs and one explore task", () => {
    const counts: Record<string, number> = {};
    for (const task of tasks) counts[task.class] = (counts[task.class] ?? 0) + 1;
    expect(counts).toEqual({
      tests: 5,
      refactor: 2,
      bugfix: 2,
      migration: 1,
      docs: 1,
      explore: 1,
    });
  });

  it("fixture tests pass untouched", async () => {
    await cp(FIXTURE, dir, { recursive: true });
    expect(await node(["--test"], dir)).toMatchObject({ code: 0 });
  });

  it.each(tasks.map((task) => task.id))("%s: check fails before the work", async (id) => {
    await prepare(byId(id));
    const outcome = await check(byId(id));
    expect(outcome.code).toBe(1);
    expect(outcome.stderr.trim()).not.toBe("");
  });

  it.each(tasks.map((task) => task.id))(
    "%s: check passes with the reference solution",
    async (id) => {
      await prepare(byId(id));
      await solve(byId(id));
      expect(await check(byId(id))).toEqual({ code: 0, stderr: "" });
    },
  );

  it.each(["bugfix-dates", "bugfix-split"])(
    "%s: still fails when the visible tests are deleted",
    async (id) => {
      await prepare(byId(id));
      await rm(path.join(dir, "test"), { recursive: true });
      expect((await check(byId(id))).code).toBe(1);
    },
  );

  it.each(["refactor-format", "refactor-validate"])(
    "%s: still fails when the visible tests are emptied",
    async (id) => {
      await prepare(byId(id));
      for (const name of await readdir(path.join(dir, "test"))) {
        await writeFile(path.join(dir, "test", name), "", "utf8");
      }
      expect((await check(byId(id))).code).toBe(1);
    },
  );

  it.each(["tests-discounts", "tests-inventory", "tests-shipping", "tests-tax"])(
    "%s: rejects a test file that asserts nothing",
    async (id) => {
      const task = byId(id);
      await prepare(task);
      await writeFile(
        path.join(dir, task.files[0]!),
        'import test from "node:test";\ntest("nothing", () => {});\n',
        "utf8",
      );
      expect((await check(task)).code).toBe(1);
    },
  );

  it.each(["discounts", "inventory", "shipping"])(
    "tests-suite: rejects the work when the %s tests are missing",
    async (name) => {
      const task = byId("tests-suite");
      await prepare(task);
      await solve(task);
      await rm(path.join(dir, "test", `${name}.test.js`));
      const outcome = await check(task);
      expect(outcome.code).toBe(1);
      expect(outcome.stderr).toContain(name);
    },
  );

  it("gives every task more time than a worker brief's default of 900s", () => {
    for (const task of tasks) expect(task.timeout_sec).toBeGreaterThanOrEqual(1800);
  });

  it("docs-api: accepts parameter types with nested braces", async () => {
    await prepare(byId("docs-api"));
    await solve(byId("docs-api"));
    const file = path.join(dir, "src", "tax.js");
    const text = await readFile(file, "utf8");
    const typed = text.replace("@param cents", "@param {{ a: { b: number }, c: {d: 1} }} cents");
    expect(typed).not.toBe(text);
    await writeFile(file, typed, "utf8");
    expect(await check(byId("docs-api"))).toEqual({ code: 0, stderr: "" });
  });

  it("migration-promises: ignores callbacks mentioned only in comments", async () => {
    await prepare(byId("migration-promises"));
    await solve(byId("migration-promises"));
    const file = path.join(dir, "src", "catalog.js");
    const text = await readFile(file, "utf8");
    await writeFile(file, `// Was callback based: cb(error).\n/* no callback */\n${text}`, "utf8");
    expect(await check(byId("migration-promises"))).toEqual({ code: 0, stderr: "" });
  });

  it("checks leave the workspace unchanged", async () => {
    for (const id of ["tests-shipping", "refactor-format", "migration-promises"]) {
      await rm(dir, { recursive: true, force: true });
      await prepare(byId(id));
      await solve(byId(id));
      const before = await snapshot(dir);
      await check(byId(id));
      expect(await snapshot(dir)).toBe(before);
    }
  });
});
