import { existsSync } from "node:fs";
import { appendFile, readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createWorkspace,
  discardRun,
  getRunState,
  landRun,
  makeRunId,
  stageChanges,
  commitChanges,
  worktreeRelative,
  WorkspaceError,
} from "../../src/core/workspace.js";
import { cleanupRuns, makeRepo, makeTempDir, removeTempDir, run } from "../helpers/repo.js";

let repo: string;

beforeEach(async () => {
  repo = await makeRepo();
});

afterEach(async () => {
  await cleanupRuns(repo);
  await removeTempDir(repo);
});

describe("workspace", () => {
  it("creates, stages, commits and lands a worktree", async () => {
    const workspace = await createWorkspace(repo, "run-land");
    expect(existsSync(workspace.worktree)).toBe(true);
    expect(worktreeRelative(workspace)).toBe(".bullpen/wt/run-land");

    await appendFile(path.join(workspace.worktree, "target.txt"), "// worker edit\n", "utf8");
    const staged = await stageChanges(workspace);
    expect(staged.files).toEqual(["target.txt"]);
    expect(staged.diffstat).toContain("1 file changed");

    expect(await commitChanges(workspace, "bullpen: test")).toBe(true);

    const result = await landRun(repo, "run-land");
    expect(result.merged).toBe(true);
    expect(result.alreadyLanded).toBe(false);

    expect(await readFile(path.join(repo, "target.txt"), "utf8")).toContain("// worker edit");
    expect(await getRunState(repo, "run-land")).toBe("landed");
    expect(existsSync(workspace.worktree)).toBe(false);
  });

  it("refuses to land a dirty worktree", async () => {
    const workspace = await createWorkspace(repo, "run-dirty");
    await appendFile(path.join(workspace.worktree, "target.txt"), "// uncommitted\n", "utf8");

    await expect(landRun(repo, "run-dirty")).rejects.toThrow(/uncommitted changes/);
    expect(await getRunState(repo, "run-dirty")).toBe("pending");
  });

  it("discards a worktree and branch", async () => {
    const workspace = await createWorkspace(repo, "run-discard");
    await appendFile(path.join(workspace.worktree, "target.txt"), "// throwaway\n", "utf8");

    await discardRun(repo, "run-discard");

    expect(existsSync(workspace.worktree)).toBe(false);
    expect(await getRunState(repo, "run-discard")).toBe("discarded");
    expect(await run("git", ["branch", "--list", "bullpen/run-discard"], repo)).toBe("");
  });

  it("refuses a repository with no commits", async () => {
    const empty = await makeTempDir("bullpen-empty-");
    try {
      await run("git", ["init", "-b", "main"], empty);
      await expect(createWorkspace(empty, "run-empty")).rejects.toThrow(WorkspaceError);
    } finally {
      await removeTempDir(empty);
    }
  });

  it("generates unique run ids", () => {
    const first = makeRunId();
    const second = makeRunId();
    expect(first).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z-[a-f0-9]{4}$/);
    expect(first).not.toBe(second);
  });
});
