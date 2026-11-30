import { randomBytes } from "node:crypto";
import { mkdir, open, readFile, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { bullpenHome } from "../util/paths.js";

export interface LockOptions {
  /** How long to wait for the lock before giving up. */
  timeoutMs?: number;
  /** A lock file older than this is treated as abandoned. */
  staleMs?: number;
  /** Poll interval while the lock is held. */
  pollMs?: number;
}

export class LockTimeoutError extends Error {
  constructor(name: string, timeoutMs: number) {
    super(`timed out after ${timeoutMs}ms waiting for lock "${name}"`);
    this.name = "LockTimeoutError";
  }
}

export function locksDir(): string {
  return path.join(bullpenHome(), "locks");
}

function safeName(name: string): string {
  return name.replace(/[^A-Za-z0-9._-]+/g, "_");
}

export function lockPath(name: string): string {
  return path.join(locksDir(), `${safeName(name)}.lock`);
}

async function removeIfStale(target: string, staleMs: number): Promise<boolean> {
  try {
    const info = await stat(target);
    if (Date.now() - info.mtimeMs <= staleMs) return false;
    await unlink(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return true;
    throw error;
  }
}

/**
 * Cross-process lock built on O_EXCL. Used to serialize runs per backend and
 * to keep state.json read-modify-write cycles from racing.
 */
export async function acquireLock(
  name: string,
  options: LockOptions = {},
): Promise<() => Promise<void>> {
  const timeoutMs = options.timeoutMs ?? 120_000;
  const staleMs = options.staleMs ?? 30 * 60_000;
  const pollMs = options.pollMs ?? 200;
  const target = lockPath(name);
  const token = randomBytes(8).toString("hex");
  const started = Date.now();

  await mkdir(path.dirname(target), { recursive: true });

  for (;;) {
    let handle;
    try {
      handle = await open(target, "wx");
      await handle.writeFile(
        JSON.stringify({
          name,
          pid: process.pid,
          token,
          acquired_at: new Date().toISOString(),
        }),
        "utf8",
      );
      await handle.close();
      handle = undefined;

      let released = false;
      return async () => {
        if (released) return;
        released = true;
        try {
          const raw = await readFile(target, "utf8");
          const parsed = JSON.parse(raw) as { token?: string };
          if (parsed.token === token) {
            await unlink(target);
          }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
      };
    } catch (error) {
      if (handle) {
        await handle.close().catch(() => {
          // The handle may already be closed.
        });
        await unlink(target).catch(() => {
          // Best effort.
        });
      }
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }

    if (await removeIfStale(target, staleMs)) {
      continue;
    }

    if (Date.now() - started >= timeoutMs) {
      throw new LockTimeoutError(name, timeoutMs);
    }

    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

export async function withLock<T>(
  name: string,
  action: () => Promise<T>,
  options: LockOptions = {},
): Promise<T> {
  const release = await acquireLock(name, options);
  try {
    return await action();
  } finally {
    await release();
  }
}
