import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { git, gitOrNull } from "../util/git.js";
import { runVerify } from "./verify.js";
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

function runStatePath(repoRoot: string, runId: string): string {
  return path.join(repoRoot, ".bullpen", "runs", runId, "state");
}

/**
 * Land/discard are explicit actions, so they leave a tiny marker next to the
 * report. A fresh run has no marker and is derived as pending.
 */
async function setRunState(repoRoot: string, runId: string, state: RunState): Promise<void> {
  const target = runStatePath(repoRoot, runId);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, `${state}\n`, "utf8");
}

async function readRunState(repoRoot: string, runId: string): Promise<RunState | undefined> {
  try {
    const value = (await readFile(runStatePath(repoRoot, runId), "utf8")).trim();
    return value === "landed" || value === "discarded" ? value : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export async function resolveRepoRoot(cwd: string): Promise<string> {
  const root = await gitOrNull(["rev-parse", "--show-toplevel"], cwd);
  if (!root) {
    throw new WorkspaceError(`${cwd} is not inside a git repository`);
  }
  return path.resolve(root);
}

/** Where a run began, so that all it changed and where it belongs stay known. */
export interface RunBase {
  commit: string;
  /** null when HEAD was detached. */
  branch: string | null;
}

function runBasePath(repoRoot: string, runId: string): string {
  return path.join(repoRoot, ".bullpen", "runs", runId, "base.json");
}

/** Undefined for runs made before the base was recorded. */
export async function readRunBase(repoRoot: string, runId: string): Promise<RunBase | undefined> {
  try {
    return JSON.parse(await readFile(runBasePath(repoRoot, runId), "utf8")) as RunBase;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function currentBranch(cwd: string): Promise<string | null> {
  return gitOrNull(["symbolic-ref", "--quiet", "--short", "HEAD"], cwd);
}

async function gitPath(cwd: string, name: string): Promise<string> {
  return path.resolve(cwd, await git(["rev-parse", "--git-path", name], cwd));
}

/**
 * Hides Bullpen's own files from git through the repository's local exclude
 * file, so no tracked file changes and nothing is committed by accident.
 */
export async function excludeBullpenDir(repoRoot: string): Promise<void> {
  const target = await gitPath(repoRoot, "info/exclude");
  let current = "";
  try {
    current = await readFile(target, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (current.split(/\r?\n/).includes(".bullpen/")) return;
  await mkdir(path.dirname(target), { recursive: true });
  const separator = current === "" || current.endsWith("\n") ? "" : "\n";
  await appendFile(target, `${separator}.bullpen/\n`, "utf8");
}

/** False once a worker has checked out something else in its worktree. */
export async function onOwnBranch(workspace: Workspace): Promise<boolean> {
  return (await currentBranch(workspace.worktree)) === workspace.branch;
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

  const base: RunBase = {
    commit: hasCommit.trim(),
    branch: await currentBranch(repoRoot),
  };
  await git(["worktree", "add", workspace.worktree, "-b", workspace.branch], repoRoot);
  const target = runBasePath(repoRoot, runId);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, `${JSON.stringify(base)}\n`, "utf8");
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
  const diffstat = lines.length > 0 ? (lines[lines.length - 1] ?? "").trim() : "";

  return { files, diffstat };
}

/**
 * Discards a failed attempt's edits, including any commits the worker made,
 * before the router tries the next backend.
 */
export async function resetWorkspace(workspace: Workspace): Promise<void> {
  if (!(await onOwnBranch(workspace))) {
    await git(["checkout", "-f", workspace.branch], workspace.worktree);
  }
  const base = await readRunBase(workspace.repoRoot, workspace.runId);
  await git(["reset", "--hard", base?.commit ?? "HEAD"], workspace.worktree);
  await git(["clean", "-fd"], workspace.worktree);
}

/** Everything the run changed, committed or only staged. */
export async function changesSinceStart(workspace: Workspace): Promise<StagedChanges> {
  await git(["add", "-A"], workspace.worktree);
  const recorded = await readRunBase(workspace.repoRoot, workspace.runId);
  const tip = (await git(["rev-parse", "HEAD"], workspace.repoRoot)).trim();
  const base =
    recorded?.commit ?? (await git(["merge-base", tip, "HEAD"], workspace.worktree)).trim();

  const files = (await git(["diff", "--cached", "--name-only", base], workspace.worktree))
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const stat = await git(["diff", "--cached", "--stat", base], workspace.worktree);
  const diffstat = stat.split(/\r?\n/).filter((line) => line.trim() !== "").at(-1)?.trim();

  return { files, diffstat: diffstat ?? "" };
}

export interface Snapshot {
  head: string;
  tree: string;
}

/** Remembers the worktree's contents, so a later worker pass can be undone. */
export async function snapshotWorkspace(workspace: Workspace): Promise<Snapshot> {
  await git(["add", "-A"], workspace.worktree);
  return {
    head: (await git(["rev-parse", "HEAD"], workspace.worktree)).trim(),
    tree: (await git(["write-tree"], workspace.worktree)).trim(),
  };
}

export async function restoreWorkspace(workspace: Workspace, snapshot: Snapshot): Promise<void> {
  await git(["reset", "--soft", snapshot.head], workspace.worktree);
  // Staged first, so that files the later pass created are removed too.
  await git(["add", "-A"], workspace.worktree);
  await git(["read-tree", "--reset", "-u", snapshot.tree], workspace.worktree);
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

const OPERATIONS: Array<[string, string]> = [
  ["MERGE_HEAD", "merge"],
  ["rebase-merge", "rebase"],
  ["rebase-apply", "rebase"],
  ["CHERRY_PICK_HEAD", "cherry-pick"],
  ["REVERT_HEAD", "revert"],
];

/**
 * Landing runs a merge, and cleans up a failed one with `merge --abort`, which
 * would throw away the user's own unfinished work.
 */
async function assertNothingInProgress(repoRoot: string): Promise<void> {
  for (const [marker, name] of OPERATIONS) {
    if (existsSync(await gitPath(repoRoot, marker))) {
      throw new WorkspaceError(`cannot land: a ${name} is in progress; finish or abort it first`);
    }
  }
}

export interface LandRunOptions {
  /** Land on the checked-out branch even if the run started elsewhere. */
  ontoCurrent?: boolean;
  /** Run again on the combined result when the branch has moved since the run. */
  verify?: { cmd: string; timeoutMs: number };
}

/**
 * Merges into a throwaway worktree and runs verify there, so that a failure or a
 * conflict never touches the user's working tree.
 */
async function verifyMerged(
  workspace: Workspace,
  head: string,
  verify: NonNullable<LandRunOptions["verify"]>,
): Promise<void> {
  const { repoRoot, runId, branch } = workspace;
  const trial = `${workspace.worktree}-merge`;
  await git(["worktree", "add", "--detach", trial, head], repoRoot);
  try {
    try {
      await git(["merge", "--no-ff", "--no-commit", branch], trial);
    } catch (error) {
      throw new WorkspaceError(
        `run ${runId} conflicts with the current branch and was not landed: ${
          (error as Error).message
        }`,
      );
    }
    const result = await runVerify(verify.cmd, trial, verify.timeoutMs);
    if (result.exit_code !== 0) {
      throw new WorkspaceError(
        `verify failed on the merged result (exit ${result.exit_code}), so run ${runId} was not landed:\n${result.tail.slice(-800)}`,
      );
    }
  } finally {
    await gitOrNull(["worktree", "remove", "--force", trial], repoRoot);
  }
}

export async function landRun(
  repoRoot: string,
  runId: string,
  options: LandRunOptions = {},
): Promise<LandResult> {
  await assertNothingInProgress(repoRoot);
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

  const base = await readRunBase(repoRoot, runId);
  if (base && branchExists.trim() === base.commit) {
    throw new WorkspaceError(`run ${runId} changed nothing, so there is nothing to land`);
  }

  const merged = await gitOrNull(
    ["branch", "--merged", "HEAD", "--list", workspace.branch],
    repoRoot,
  );
  if (merged && merged.trim() !== "") {
    await setRunState(repoRoot, runId, "landed");
    if (existsSync(workspace.worktree)) {
      await git(["worktree", "remove", workspace.worktree], repoRoot);
    }
    return { merged: false, alreadyLanded: true, branch: workspace.branch };
  }

  const checkedOut = await currentBranch(repoRoot);
  if (base?.branch && checkedOut !== base.branch && !options.ontoCurrent) {
    throw new WorkspaceError(
      `run ${runId} started on "${base.branch}" but ${
        checkedOut ? `"${checkedOut}"` : "a detached HEAD"
      } is checked out; switch back, or pass --onto-current`,
    );
  }

  if (options.verify && base) {
    const head = await git(["rev-parse", "HEAD"], repoRoot);
    // An unmoved branch would merge into exactly what verify already passed.
    if (head !== base.commit) await verifyMerged(workspace, head, options.verify);
  }

  try {
    await git(["merge", "--no-ff", workspace.branch, "-m", `bullpen: land ${runId}`], repoRoot);
  } catch (error) {
    await gitOrNull(["merge", "--abort"], repoRoot);
    throw error;
  }

  await setRunState(repoRoot, runId, "landed");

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

  await setRunState(repoRoot, runId, "discarded");
}

/** Land/discard markers win; otherwise a live branch/worktree means pending. */
export async function getRunState(repoRoot: string, runId: string): Promise<RunState> {
  const marked = await readRunState(repoRoot, runId);
  if (marked) return marked;

  const workspace = workspaceFor(repoRoot, runId);
  const branchExists = await gitOrNull(
    ["rev-parse", "--verify", `refs/heads/${workspace.branch}`],
    repoRoot,
  );

  return branchExists || existsSync(workspace.worktree) ? "pending" : "discarded";
}
