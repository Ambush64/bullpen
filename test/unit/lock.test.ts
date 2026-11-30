import { mkdir, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  acquireLock,
  lockPath,
  LockTimeoutError,
  withLock,
} from "../../src/core/lock.js";
import { makeTempDir, removeTempDir } from "../helpers/repo.js";

let home: string;
let previousHome: string | undefined;

beforeEach(async () => {
  previousHome = process.env.BULLPEN_HOME;
  home = await makeTempDir("bullpen-home-");
  process.env.BULLPEN_HOME = home;
});

afterEach(async () => {
  await removeTempDir(home);
  if (previousHome === undefined) delete process.env.BULLPEN_HOME;
  else process.env.BULLPEN_HOME = previousHome;
});

describe("cross-process lock", () => {
  it("acquires and releases a lock", async () => {
    const release = await acquireLock("backend-opencode");
    await expect(
      acquireLock("backend-opencode", { timeoutMs: 100, pollMs: 10 }),
    ).rejects.toBeInstanceOf(LockTimeoutError);

    await release();
    const again = await acquireLock("backend-opencode", { timeoutMs: 100, pollMs: 10 });
    await again();
  });

  it("runs an action while holding the lock", async () => {
    const value = await withLock("state", async () => "done");
    expect(value).toBe("done");
  });

  it("steals a stale lock file", async () => {
    const target = lockPath("stale");
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, "not-json", "utf8");
    const old = new Date(Date.now() - 60 * 60_000);
    await utimes(target, old, old);

    const release = await acquireLock("stale", { timeoutMs: 500, staleMs: 1_000 });
    await release();
  });
});
