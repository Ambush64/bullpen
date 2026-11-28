import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runProcess, sanitizeEnv } from "../../src/core/runner.js";
import { makeTempDir, removeTempDir } from "../helpers/repo.js";

const fakeBackend = fileURLToPath(new URL("../fixtures/fakebackend.mjs", import.meta.url));

describe("runner", () => {
  it("captures stdout and a zero exit code", async () => {
    const cwd = await makeTempDir("bullpen-run-");
    try {
      const result = await runProcess("node", ["-e", "process.stdout.write('hello')"], {
        cwd,
        timeoutMs: 10_000,
      });
      expect(result.stdout).toBe("hello");
      expect(result.exitCode).toBe(0);
      expect(result.timedOut).toBe(false);
    } finally {
      await removeTempDir(cwd);
    }
  });

  it("captures a non-zero exit code", async () => {
    const cwd = await makeTempDir("bullpen-run-");
    try {
      const result = await runProcess("node", ["-e", "process.exit(3)"], {
        cwd,
        timeoutMs: 10_000,
      });
      expect(result.exitCode).toBe(3);
      expect(result.timedOut).toBe(false);
    } finally {
      await removeTempDir(cwd);
    }
  });

  it("reports a missing binary as a spawn error", async () => {
    const cwd = await makeTempDir("bullpen-run-");
    try {
      const result = await runProcess("definitely-not-a-real-binary-xyz", [], {
        cwd,
        timeoutMs: 10_000,
      });
      expect(result.spawnError).toMatch(/ENOENT/);
    } finally {
      await removeTempDir(cwd);
    }
  });

  it("kills a hanging worker on timeout", async () => {
    const cwd = await makeTempDir("bullpen-run-");
    try {
      const result = await runProcess("node", [fakeBackend, "prompt"], {
        cwd,
        timeoutMs: 800,
        env: { ...process.env, FAKE_BEHAVIOR: "hang" },
      });
      expect(result.timedOut).toBe(true);
      expect(result.durationMs).toBeLessThan(20_000);
    } finally {
      await removeTempDir(cwd);
    }
  });

  it("strips *_KEY, *_TOKEN and *_SECRET from the worker env", async () => {
    const cwd = await makeTempDir("bullpen-run-");
    process.env.BULLPEN_TEST_SECRET = "leak";
    process.env.BULLPEN_TEST_TOKEN = "leak";
    process.env.BULLPEN_TEST_KEY = "leak";
    process.env.BULLPEN_TEST_VISIBLE = "visible";
    try {
      const result = await runProcess(
        "node",
        [
          "-e",
          "process.stdout.write(JSON.stringify({s:process.env.BULLPEN_TEST_SECRET??'absent',t:process.env.BULLPEN_TEST_TOKEN??'absent',k:process.env.BULLPEN_TEST_KEY??'absent',v:process.env.BULLPEN_TEST_VISIBLE??'absent'}))",
        ],
        { cwd, timeoutMs: 10_000 },
      );
      expect(JSON.parse(result.stdout)).toEqual({
        s: "absent",
        t: "absent",
        k: "absent",
        v: "visible",
      });
      expect(sanitizeEnv({ A_KEY: "x", B_TOKEN: "y", C_SECRET: "z", D: "keep" })).toEqual({
        D: "keep",
        NO_COLOR: "1",
      });
    } finally {
      delete process.env.BULLPEN_TEST_SECRET;
      delete process.env.BULLPEN_TEST_TOKEN;
      delete process.env.BULLPEN_TEST_KEY;
      delete process.env.BULLPEN_TEST_VISIBLE;
      await removeTempDir(cwd);
    }
  });
});
