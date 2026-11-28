import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export class GitError extends Error {
  readonly stdout: string;
  readonly stderr: string;

  constructor(message: string, stdout = "", stderr = "") {
    super(message);
    this.name = "GitError";
    this.stdout = stdout;
    this.stderr = stderr;
  }
}

export async function git(args: string[], cwd: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync("git", args, {
      cwd,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    });
    return stdout.trim();
  } catch (error) {
    const detail = error as { stdout?: string; stderr?: string; message: string };
    const stderr = (detail.stderr ?? "").trim();
    throw new GitError(
      `git ${args.join(" ")} failed: ${stderr || detail.message}`,
      detail.stdout ?? "",
      stderr,
    );
  }
}

export async function gitOrNull(args: string[], cwd: string): Promise<string | null> {
  try {
    return await git(args, cwd);
  } catch {
    return null;
  }
}
