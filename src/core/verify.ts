import { runProcess } from "./runner.js";

export interface VerifyResult {
  cmd: string;
  exit_code: number;
  tail: string;
  timedOut: boolean;
}

const TAIL_LINES = 20;

export function tailLines(text: string, count = TAIL_LINES): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  while (lines.length > 0 && (lines[lines.length - 1] ?? "").trim() === "") {
    lines.pop();
  }
  return lines.slice(-count).join("\n");
}

/**
 * Runs the brief's verify command inside the worktree.
 * A timeout is reported as exit code 124 (the shell convention).
 */
export async function runVerify(
  cmd: string,
  cwd: string,
  timeoutMs: number,
): Promise<VerifyResult> {
  const result = await runProcess(cmd, [], {
    cwd,
    timeoutMs,
    shell: true,
    maxOutputBytes: 2 * 1024 * 1024,
  });

  const combined = [result.stdout, result.stderr].filter((part) => part.trim() !== "").join("\n");
  const tail = tailLines(combined);

  if (result.spawnError) {
    return {
      cmd,
      exit_code: -1,
      tail: tailLines(`${tail}\n${result.spawnError}`),
      timedOut: false,
    };
  }

  return {
    cmd,
    exit_code: result.timedOut ? 124 : (result.exitCode ?? -1),
    tail,
    timedOut: result.timedOut,
  };
}
