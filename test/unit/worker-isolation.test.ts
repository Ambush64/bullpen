import { describe, expect, it } from "vitest";
import { collectErrors, collectSummary, collectUsage, parseOutput } from "../../src/core/parsers/index.js";
import { loadBackend } from "../../src/core/registry.js";
import { trimSummary } from "../../src/core/report.js";
import { runProcess } from "../../src/core/runner.js";

describe("worker working directory", () => {
  it("sets PWD to the working directory, whatever the caller's shell had", async () => {
    const cwd = process.cwd();
    const result = await runProcess(
      process.execPath,
      ["-e", "process.stdout.write(process.env.PWD ?? '')"],
      { cwd, timeoutMs: 30_000, env: { ...process.env, PWD: "/the/main/repository" } },
    );
    expect(result.stdout).toBe(cwd);
  });
});

/** The event shapes Kilo 7.8.40 printed in a real run, cut to the fields used. */
const KILO = [
  { type: "step_start", part: { type: "step-start" } },
  {
    type: "tool_use",
    part: { type: "tool", tool: "read", state: { input: { filePath: "target.txt" } } },
  },
  {
    type: "step_finish",
    part: { tokens: { input: 100, output: 10, reasoning: 5, cache: { read: 900, write: 20 } } },
  },
  {
    type: "text",
    part: { type: "text", text: "## Summary\nAppended hello.\n\n## Risks\n- none" },
  },
  {
    type: "step_finish",
    part: { tokens: { input: 30, output: 4, reasoning: 0, cache: { read: 0, write: 0 } } },
  },
]
  .map((event) => JSON.stringify(event))
  .join("\n");

describe("kilo output", () => {
  it("is read as JSON lines, giving the worker's summary and reported tokens", async () => {
    const events = parseOutput((await loadBackend("kilo")).output, KILO);

    expect(collectSummary(events)).toBe("Appended hello.");
    expect(collectUsage(events)).toEqual({ input: 150, output: 19 });
  });

  it("reports the message of an error event", () => {
    const line = JSON.stringify({
      type: "error",
      error: { name: "APIError", data: { message: "You need to sign in to use this model." } },
    });
    expect(collectErrors(parseOutput("jsonl", line))).toEqual([
      "You need to sign in to use this model.",
    ]);
  });
});

describe("trimSummary", () => {
  it("caps text with few spaces, so a raw log cannot flood the report", () => {
    const trimmed = trimSummary(`{"a":"${"x".repeat(5000)}"}`);
    expect(trimmed.length).toBeLessThanOrEqual(1200);
    expect(trimmed.endsWith("…")).toBe(true);
  });
});
