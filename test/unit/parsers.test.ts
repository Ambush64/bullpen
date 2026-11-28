import { describe, expect, it } from "vitest";
import {
  collectRisks,
  collectSummary,
  collectText,
  collectUsage,
  parseOutput,
} from "../../src/core/parsers/index.js";

describe("text parser", () => {
  it("extracts a summary and risks from markdown", () => {
    const events = parseOutput(
      "text",
      "I edited target.txt.\n\n## Summary\nAdded one line and ran verify.\n\n## Risks\n- none\n- slow CI\n",
    );

    expect(collectText(events)).toContain("I edited target.txt.");
    expect(collectSummary(events)).toBe("Added one line and ran verify.");
    expect(collectRisks(events)).toEqual(["none", "slow CI"]);
  });

  it("returns no events for empty output", () => {
    expect(parseOutput("text", "  \n")).toEqual([]);
  });
});

describe("json parser", () => {
  it("reads summary, risks and usage", () => {
    const events = parseOutput(
      "json",
      JSON.stringify({
        summary: "Done.",
        risks: ["none"],
        usage: { input_tokens: 100, output_tokens: 20 },
      }),
    );

    expect(collectSummary(events)).toBe("Done.");
    expect(collectRisks(events)).toEqual(["none"]);
    expect(collectUsage(events)).toEqual({ input: 100, output: 20 });
  });

  it("reads a result string", () => {
    const events = parseOutput("json", JSON.stringify({ result: "all good" }));
    expect(collectText(events)).toBe("all good");
  });

  it("falls back to text when the payload is not JSON", () => {
    const events = parseOutput("json", "not json at all");
    expect(collectText(events)).toBe("not json at all");
  });
});

describe("jsonl parser", () => {
  it("reads codex-style events", () => {
    const lines = [
      JSON.stringify({ type: "thread.started", thread_id: "t1" }),
      JSON.stringify({
        type: "item.completed",
        item: {
          type: "agent_message",
          text: "Fixed it.\n\n## Summary\nOne-line fix.\n\n## Risks\n- none\n",
        },
      }),
      JSON.stringify({
        type: "turn.completed",
        usage: { input_tokens: 500, output_tokens: 50 },
      }),
    ].join("\n");

    const events = parseOutput("jsonl", lines);
    expect(collectSummary(events)).toBe("One-line fix.");
    expect(collectRisks(events)).toEqual(["none"]);
    expect(collectUsage(events)).toEqual({ input: 500, output: 50 });
  });

  it("sums multiple usage events", () => {
    const lines = [
      JSON.stringify({ type: "usage", usage: { input_tokens: 10, output_tokens: 1 } }),
      JSON.stringify({ type: "usage", usage: { input_tokens: 5, output_tokens: 2 } }),
    ].join("\n");
    expect(collectUsage(parseOutput("jsonl", lines))).toEqual({ input: 15, output: 3 });
  });

  it("ignores garbage lines and falls back when nothing parses", () => {
    const events = parseOutput("jsonl", "plain text output");
    expect(collectText(events)).toBe("plain text output");
  });
});
