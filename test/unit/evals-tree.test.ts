import { describe, expect, it } from "vitest";
import { descendants } from "../../evals/lib/tree.js";
import { runProcess } from "../../src/core/runner.js";

describe("descendants", () => {
  it("lists every process below the root, however deep, and nothing else", () => {
    const ps = "  1   0\n 10   1\n 11  10\n 12  11\n 13  10\n 20   1\n 21  20\n";
    expect(descendants(ps, 10).sort()).toEqual([11, 12, 13]);
    expect(descendants(ps, 99)).toEqual([]);
  });
});

describe("runProcess onTimeout", () => {
  it("reports the process id before killing it, only on timeout", async () => {
    const seen: number[] = [];
    const options = { cwd: process.cwd(), onTimeout: (pid: number) => void seen.push(pid) };

    await runProcess(process.execPath, ["-e", ""], { ...options, timeoutMs: 30_000 });
    expect(seen).toEqual([]);

    const result = await runProcess(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      ...options,
      timeoutMs: 500,
    });
    expect(result.timedOut).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBeGreaterThan(0);
  });
});
