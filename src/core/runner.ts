import { spawn, type ChildProcess } from "node:child_process";
import { resolveWindowsCommand } from "../util/win-shim.js";

export interface ProcessResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  spawnError?: string;
  durationMs: number;
}

export interface RunProcessOptions {
  cwd: string;
  timeoutMs: number;
  env?: NodeJS.ProcessEnv;
  stdin?: string;
  shell?: boolean;
  maxOutputBytes?: number;
  /** Called with the child's pid just before a timed-out child is killed. */
  onTimeout?: (pid: number) => void;
}

const SECRET_ENV = /_(KEY|TOKEN|SECRET)$/i;
const DEFAULT_MAX_OUTPUT = 8 * 1024 * 1024;

/**
 * PLAN.md §9: strip *_KEY, *_TOKEN and *_SECRET from the worker environment.
 * Phase 1 has no per-backend env allowlist; Phase 2 can add one to the YAML.
 * TODO(Phase 2): per-backend env_passthrough allowlist.
 */
export function sanitizeEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined || SECRET_ENV.test(key)) continue;
    clean[key] = value;
  }
  clean.NO_COLOR = "1";
  return clean;
}

function killTree(child: ChildProcess): void {
  const pid = child.pid;
  if (pid === undefined) return;

  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    }).on("error", () => {
      // The child may already be gone.
    });
    return;
  }

  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      child.kill("SIGKILL");
    } catch {
      // Already exited.
    }
  }
}

/**
 * Spawns a command, captures stdout/stderr, and kills the whole process group
 * when the timeout elapses (PLAN.md §9). Never rejects for a non-zero exit.
 */
export function runProcess(
  command: string,
  args: string[],
  options: RunProcessOptions,
): Promise<ProcessResult> {
  const started = Date.now();
  const maxOutput = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT;

  return new Promise<ProcessResult>((resolve) => {
    let stdout = "";
    let stderr = "";
    let truncated = false;
    let timedOut = false;
    let settled = false;
    let timeoutTimer: NodeJS.Timeout | undefined;
    let killTimer: NodeJS.Timeout | undefined;

    const append = (current: string, chunk: Buffer): string => {
      if (current.length >= maxOutput) {
        truncated = true;
        return current;
      }
      return current + chunk.toString("utf8");
    };

    // OpenCode and Kilo take their project from PWD, which a shell leaves
    // pointing at the user's repository rather than the worktree.
    const env = { ...(options.env ?? sanitizeEnv()), PWD: options.cwd };
    const target =
      process.platform === "win32" && !options.shell
        ? resolveWindowsCommand(command, env)
        : { command, prefix: [] };

    const child = spawn(target.command, [...target.prefix, ...args], {
      cwd: options.cwd,
      env,
      shell: options.shell ?? false,
      detached: process.platform !== "win32",
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });

    const finish = (exitCode: number | null, signal: NodeJS.Signals | null): void => {
      if (settled) return;
      settled = true;
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (killTimer) clearTimeout(killTimer);
      const suffix = truncated ? "\n[output truncated by bullpen]\n" : "";
      resolve({
        exitCode,
        signal,
        stdout: stdout + suffix,
        stderr: stderr + suffix,
        timedOut,
        durationMs: Date.now() - started,
      });
    };

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout = append(stdout, chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = append(stderr, chunk);
    });

    child.on("error", (error: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (killTimer) clearTimeout(killTimer);
      resolve({
        exitCode: null,
        signal: null,
        stdout,
        stderr,
        timedOut,
        spawnError: error.message,
        durationMs: Date.now() - started,
      });
    });

    child.on("close", (code, signal) => finish(code, signal));

    if (options.stdin !== undefined && child.stdin) {
      child.stdin.on("error", () => {
        // EPIPE when the worker exits before reading stdin.
      });
      child.stdin.end(options.stdin);
    } else {
      child.stdin?.end();
    }

    timeoutTimer = setTimeout(() => {
      timedOut = true;
      if (child.pid !== undefined) options.onTimeout?.(child.pid);
      killTree(child);
      // Do not hang forever if the kill itself fails.
      killTimer = setTimeout(() => finish(null, "SIGKILL"), 5000);
    }, options.timeoutMs);
  });
}
