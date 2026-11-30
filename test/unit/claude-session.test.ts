import { writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  parseClaudeSessionJsonl,
  readClaudeSessionUsage,
  usageDelta,
  weightedTokens,
  type ClaudeUsage,
} from "../../src/core/measure/claude-session.js";
import { makeTempDir, removeTempDir } from "../helpers/repo.js";

let dir: string;

beforeEach(async () => {
  dir = await makeTempDir("bullpen-claude-session-");
});

afterEach(async () => {
  await removeTempDir(dir);
});

const SESSION = [
  JSON.stringify({ type: "user", message: { role: "user", content: "hello" } }),
  JSON.stringify({
    type: "assistant",
    message: {
      role: "assistant",
      usage: {
        input_tokens: 100,
        output_tokens: 20,
        cache_read_input_tokens: 300,
        cache_creation_input_tokens: 50,
      },
    },
  }),
  JSON.stringify({
    type: "assistant",
    message: { usage: { inputTokens: 10, outputTokens: 5 } },
  }),
  "{not valid json",
  "",
  JSON.stringify({ type: "assistant", message: { usage: {} } }),
].join("\n");

describe("Claude session measurement", () => {
  it("sums message.usage blocks and ignores malformed lines", () => {
    const usage = parseClaudeSessionJsonl(SESSION);
    expect(usage).toEqual({
      input: 110,
      output: 25,
      cache_read: 300,
      cache_creation: 50,
      total: 485,
      blocks: 2,
    });
  });

  it("returns an empty usage for an empty session", () => {
    expect(parseClaudeSessionJsonl("")).toEqual({
      input: 0,
      output: 0,
      cache_read: 0,
      cache_creation: 0,
      total: 0,
      blocks: 0,
    });
  });

  it("counts one API message once when it spans several lines", () => {
    // Claude Code writes one line per content block and repeats the usage on each.
    const line = (id: string, output: number) =>
      JSON.stringify({
        type: "assistant",
        message: {
          id,
          usage: { input_tokens: 2, output_tokens: output, cache_read_input_tokens: 100 },
        },
      });

    const usage = parseClaudeSessionJsonl(
      [line("msg_a", 30), line("msg_a", 30), line("msg_b", 7)].join("\n"),
    );

    expect(usage).toEqual({
      input: 4,
      output: 37,
      cache_read: 200,
      cache_creation: 0,
      total: 241,
      blocks: 2,
    });
  });

  it("uses the last usage written for a message", () => {
    const line = (output: number) =>
      JSON.stringify({ message: { id: "msg_a", usage: { output_tokens: output } } });

    const usage = parseClaudeSessionJsonl([line(1), line(250)].join("\n"));

    expect(usage.output).toBe(250);
    expect(usage.blocks).toBe(1);
  });

  it("counts cache reads at one tenth", () => {
    const usage: ClaudeUsage = {
      input: 10,
      output: 20,
      cache_creation: 30,
      cache_read: 1005,
      total: 1065,
      blocks: 1,
    };

    expect(weightedTokens(usage)).toBe(161);
  });

  it("reads a session file", async () => {
    const file = path.join(dir, "session.jsonl");
    await writeFile(file, SESSION, "utf8");
    const usage = await readClaudeSessionUsage(file);
    expect(usage.total).toBe(485);
  });

  it("computes a non-negative delta between two snapshots", () => {
    const before: ClaudeUsage = {
      input: 10,
      output: 5,
      cache_read: 20,
      cache_creation: 0,
      total: 35,
      blocks: 1,
    };
    const after: ClaudeUsage = {
      input: 40,
      output: 15,
      cache_read: 60,
      cache_creation: 5,
      total: 120,
      blocks: 3,
    };

    expect(usageDelta(before, after)).toEqual({
      input: 30,
      output: 10,
      cache_read: 40,
      cache_creation: 5,
      total: 85,
      blocks: 2,
    });
    expect(usageDelta(after, before).total).toBe(0);
  });
});
