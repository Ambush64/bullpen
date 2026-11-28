import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { git, gitOrNull } from "../util/git.js";
import { toPosix } from "../util/paths.js";

export type RunState = "pending" | "landed" | "discarded";

export interface Workspace {
  repoRoot: string;
  runId: string;
  worktree: string;
  branch: string;
}

export class WorkspaceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkspaceError";
  }
}

/** e.g. 2026-10-30T07-12-04Z-a1b2 */
export function makeRunId(now = new Date()): string {
  const stamp = now.toISOString().replace(/\.\d{3}Z$/, "Z").replace(/:/g, "-");
  return `${stamp}-${randomBytes(2).toString("hex")}`;
}

export function branchName(runId: string): string {
  return `bullpen/${runId}`;
}

export function worktreePath(repoRoot: string, runId: string): string {
  return path.join(repoRoot, ".bullpen", "wt", runId);
}

export function workspaceFor(repoRoot: string, runId: string): Workspace {
  return {
    repoRoot,
    runId,
    worktree: worktreePath(repoRoot, runId),
    branch: branchName(runId),
  };
}

export function worktreeRelative(workspace: Workspace): string {
  return toPosix(path.relative(workspace.repoRoot, workspace.worktree));
}

export async function resolveRepoRoot(cwd: string): Promise<string> {
  const root = await gitOrNull(["rev-parse", "--show-toplevel"], cwd);
  if (!root) {
    throw new WorkspaceError(`${cwd} is not inside a git repository`);
  }
  return path.resolve(root);
}

/** PLAN.md §9: worktrees only, and refuse a repo with no commits. */
export async function createWorkspace(repoRoot: string, runId: string): Promise<Workspace> {
  const hasCommit = await gitOrNull(["rev-parse", "--verify", "HEAD"], repoRoot);
  if (!hasCommit) {
    throw new WorkspaceError(
      "repository has no commits; make an initial commit before delegating",
    );
  }

  const workspace = workspaceFor(repoRoot, runId);
  await mkdir(path.dirname(workspace.worktree), { recursive: true });

  await git(["worktree", "add", workspace.worktree, "-b", workspace.branch], repoRoot);
  return workspace;
}

export interface StagedChanges {
  files: string[];
  diffstat: string;
}

/** Stages everything in the worktree and reports the diff without committing. */
export async function stageChanges(workspace: Workspace): Promise<StagedChanges> {
  await git(["add", "-A"], workspace.worktree);

  const files = (await git(["diff", "--cached", "--name-only"], workspace.worktree))
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const stat = await git(["diff", "--cached", "--stat"], workspace.worktree);
  const lines = stat.split(/\r?\n/).filter((line) => line.trim() !== "");
  const diffstat = lines.length > 0 ? (lines[lines.length - 1] ?? "") : "";

  return { files, diffstat };
}

export async function commitChanges(workspace: Workspace, message: string): Promise<boolean> {
  const staged = await git(["diff", "--cached", "--name-only"], workspace.worktree);
  if (staged.trim() === "") {
    return false;
  }
  await git(["commit", "-m", message], workspace.worktree);
  return true;
}

export interface LandResult {
  merged: boolean;
  alreadyLanded: boolean;
  branch: string;
}

export async function landRun(repoRoot: string, runId: string): Promise<LandResult> {
  const workspace = workspaceFor(repoRoot, runId);
  const branchExists = await gitOrNull(
    ["rev-parse", "--verify", `refs/heads/${workspace.branch}`],
    repoRoot,
  );
  if (!branchExists) {
    throw new WorkspaceError(
      `branch ${workspace.branch} not found (run may have been discarded)`,
    );
  }

  if (existsSync(workspace.worktree)) {
    const dirty = await git(["status", "--porcelain"], workspace.worktree);
    if (dirty.trim() !== "") {
      throw new WorkspaceError(
        `run ${runId} has uncommitted changes in its worktree; inspect or discard it first`,
      );
    }
  }

  const merged = await gitOrNull(
    ["branch", "--merged", "HEAD", "--list", workspace.branch],
    repoRoot,
  );
  if (merged && merged.trim() !== "") {
    if (existsSync(workspace.worktree)) {
      await git(["worktree", "remove", workspace.worktree], repoRoot);
    }
    return { merged: false, alreadyLanded: true, branch: workspace.branch };
  }

  try {
    await git(["merge", "--no-ff", workspace.branch, "-m", `bullpen: land ${runId}`], repoRoot);
  } catch (error) {
    await gitOrNull(["merge", "--abort"], repoRoot);
    throw error;
  }

  if (existsSync(workspace.worktree)) {
    await git(["worktree", "remove", workspace.worktree], repoRoot);
  }

  return { merged: true, alreadyLanded: false, branch: workspace.branch };
}

export async function discardRun(repoRoot: string, runId: string): Promise<void> {
  const workspace = workspaceFor(repoRoot, runId);

  if (existsSync(workspace.worktree)) {
    await git(["worktree", "remove", "--force", workspace.worktree], repoRoot);
  }

  const branchExists = await gitOrNull(
    ["rev-parse", "--verify", `refs/heads/${workspace.branch}`],
    repoRoot,
  );
  if (branchExists) {
    await git(["branch", "-D", workspace.branch], repoRoot);
  }
}

/**
 * Derived state, so status needs no extra state file:
 * merged branch -> landed, existing branch/worktree -> pending,
 * no branch and no worktree -> discarded.
 */
export async function getRunState(repoRoot: string, runId: string): Promise<RunState> {
  const workspace = workspaceFor(repoRoot, runId);

  const branchExists = await gitOrNull(
    ["rev-parse", "--verify", `refs/heads/${workspace.branch}`],
    repoRoot,
  );
  if (branchExists) {
    const merged = await gitOrNull(
      ["branch", "--merged", "HEAD", "--list", workspace.branch],
      repoRoot,
    );
    if (merged && merged.trim() !== "") {
      return "landed";
    }
    return "pending";
  }

  return existsSync(workspace.worktree) ? "pending" : "discarded";
}
