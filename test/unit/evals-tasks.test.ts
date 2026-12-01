import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildPrompt, loadTasks } from "../../evals/lib/tasks.js";
import { makeTempDir, removeTempDir } from "../helpers/repo.js";

let dir: string;

beforeEach(async () => {
  dir = await makeTempDir("bullpen-evals-tasks-");
});

afterEach(async () => {
  await removeTempDir(dir);
});

async function addTask(name: string, id = name): Promise<void> {
  await mkdir(path.join(dir, name), { recursive: true });
  const text = [
    "---",
    `id: ${id}`,
    "class: tests",
    "verify: npm test",
    "files: [test/a.test.js]",
    "timeout_sec: 60",
    "---",
    `Request for ${id}.`,
    "",
  ].join("\n");
  await writeFile(path.join(dir, name, "task.md"), text, "utf8");
}

describe("loadTasks", () => {
  it("loads tasks sorted by id, skipping _ directories", async () => {
    await addTask("b-task");
    await addTask("a-task");
    await mkdir(path.join(dir, "_lib"));

    const tasks = await loadTasks(dir);

    expect(tasks.map((task) => task.id)).toEqual(["a-task", "b-task"]);
    expect(tasks[0]).toMatchObject({
      class: "tests",
      verify: "npm test",
      files: ["test/a.test.js"],
      timeout_sec: 60,
      request: "Request for a-task.",
      dir: path.join(dir, "a-task"),
    });
  });

  it("rejects a task whose id differs from its directory", async () => {
    await addTask("a-task", "other");
    await expect(loadTasks(dir)).rejects.toThrow(/a-task/);
  });

  it("rejects an unknown id in only", async () => {
    await addTask("a-task");
    await expect(loadTasks(dir, ["nope"])).rejects.toThrow(/nope/);
  });

  it("keeps only the requested ids", async () => {
    await addTask("a-task");
    await addTask("b-task");
    expect((await loadTasks(dir, ["b-task"])).map((task) => task.id)).toEqual(["b-task"]);
  });
});

describe("buildPrompt", () => {
  it("asks Claude to review before landing in the review flow", async () => {
    await addTask("a-task");
    const [task] = await loadTasks(dir);

    const reviewed = buildPrompt(task!, "bullpen", "fake", "review");

    expect(reviewed).toContain("review the result");
    expect(reviewed).toContain("bullpen revise");
    expect(buildPrompt(task!, "alone", "fake", "review")).toBe(
      buildPrompt(task!, "alone", "fake"),
    );
  });

  it("gives both arms the same request, verify command and file list", async () => {
    await addTask("a-task");
    const [task] = await loadTasks(dir);

    const alone = buildPrompt(task!, "alone", "fake");
    const bullpen = buildPrompt(task!, "bullpen", "fake");

    expect(alone).toContain("Request for a-task.");
    expect(alone).toContain("npm test");
    expect(alone).toContain("test/a.test.js");
    expect(alone).not.toMatch(/bullpen/i);
    expect(bullpen).toBe(
      `${alone}\n\nUse the Bullpen skill to delegate this task with \`--backend fake\`, and land the result if it succeeds.`,
    );
  });
});
