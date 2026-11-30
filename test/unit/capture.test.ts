import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureReview, claimBrief, markSession } from "../../src/core/measure/capture.js";
import { addMessage } from "../helpers/session.js";
import { makeTempDir, removeTempDir } from "../helpers/repo.js";

let dir: string;
let file: string;
let previous: Record<string, string | undefined>;
const ENV = ["BULLPEN_HOME", "CLAUDE_CONFIG_DIR", "CLAUDE_CODE_SESSION_ID"];

beforeEach(async () => {
  previous = Object.fromEntries(ENV.map((name) => [name, process.env[name]]));
  dir = await makeTempDir("bullpen-capture-");
  process.env.BULLPEN_HOME = path.join(dir, "home");
  process.env.CLAUDE_CONFIG_DIR = path.join(dir, "claude");
  delete process.env.CLAUDE_CODE_SESSION_ID;
  file = path.join(dir, "session.jsonl");
  await writeFile(file, "", "utf8");
  await addMessage(file, 1000);
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const name of ENV) {
    const value = previous[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await removeTempDir(dir);
});

async function review(runId: string): Promise<number | undefined> {
  let recorded: number | undefined;
  await captureReview(runId, file, async (tokens) => {
    recorded = tokens;
  });
  return recorded;
}

/** Mark, then claim and finish a delegate that produced these runs. */
async function delegated(...runIds: string[]): Promise<void> {
  await markSession(file);
  const claim = await claimBrief(file, runIds.length);
  await claim?.finish(runIds);
}

describe("session capture", () => {
  it("charges the brief with the usage since the mark", async () => {
    expect(await markSession(file)).toEqual({ id: "session", tokens: 1000 });
    await addMessage(file, 500);

    expect((await claimBrief(file, 1))?.shares).toEqual([500]);
  });

  it("splits the brief across a batch, first run taking the remainder", async () => {
    await markSession(file);
    await addMessage(file, 10);

    expect((await claimBrief(file, 3))?.shares).toEqual([4, 3, 3]);
  });

  it("claims nothing without a mark", async () => {
    expect(await claimBrief(file, 1)).toBeUndefined();
    expect(await claimBrief(undefined, 1)).toBeUndefined();
  });

  it("uses up the mark once a run is produced", async () => {
    await delegated("a");

    expect(await claimBrief(file, 1)).toBeUndefined();
  });

  it("restores the mark when no run is produced", async () => {
    await markSession(file);
    await addMessage(file, 50);
    const claim = await claimBrief(file, 1);
    await claim?.finish([]);

    expect((await claimBrief(file, 1))?.shares).toEqual([50]);
  });

  it("gives a second concurrent delegate nothing", async () => {
    await markSession(file);

    expect(await claimBrief(file, 1)).toBeDefined();
    expect(await claimBrief(file, 1)).toBeUndefined();
  });

  it("restarts the count at a second mark", async () => {
    await markSession(file);
    await addMessage(file, 100);
    await markSession(file);
    await addMessage(file, 7);

    expect((await claimBrief(file, 1))?.shares).toEqual([7]);
  });

  it("counts each run's review once, without overlap", async () => {
    await delegated("a", "b");

    await addMessage(file, 40);
    expect(await review("a")).toBe(40);
    await addMessage(file, 5);
    expect(await review("b")).toBe(5);
    expect(await review("a")).toBeUndefined();
  });

  it("leaves a review uncounted while the next brief is being written", async () => {
    await delegated("a");
    await markSession(file);
    await addMessage(file, 9);

    expect(await review("a")).toBeUndefined();
    expect((await claimBrief(file, 1))?.shares).toEqual([9]);
  });

  it("keeps the count of a mark made while delegate runs", async () => {
    await markSession(file);
    const claim = await claimBrief(file, 1);
    await markSession(file);
    await addMessage(file, 8);
    await claim?.finish(["a"]);

    expect((await claimBrief(file, 1))?.shares).toEqual([8]);
  });

  it("ignores usage added while delegate runs", async () => {
    await markSession(file);
    const claim = await claimBrief(file, 1);
    await addMessage(file, 100);
    await claim?.finish(["a"]);
    await addMessage(file, 3);

    expect(await review("a")).toBe(3);
  });

  it("retries a review whose record failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await delegated("a");
    await addMessage(file, 20);

    await captureReview("a", file, async () => {
      throw new Error("disk full");
    });

    expect(await review("a")).toBe(20);
  });

  it("never records a negative review when the session shrinks", async () => {
    await delegated("a");
    await writeFile(file, "", "utf8");
    await addMessage(file, 1);

    expect(await review("a")).toBe(0);
  });

  it("finds the session from the Claude Code environment", async () => {
    const found = path.join(dir, "claude", "projects", "p", "abc.jsonl");
    await mkdir(path.dirname(found), { recursive: true });
    await writeFile(found, "", "utf8");
    process.env.CLAUDE_CODE_SESSION_ID = "abc";

    expect(await markSession()).toEqual({ id: "abc", tokens: 0 });
    await addMessage(found, 12);
    expect((await claimBrief(undefined, 1))?.shares).toEqual([12]);
  });

  it("marks nothing without a Claude session", async () => {
    expect(await markSession()).toBeUndefined();
  });

  it("warns and claims nothing when the session file is gone", async () => {
    const warn = vi.spyOn(console, "error").mockImplementation(() => {});
    await markSession(file);
    await rm(file);

    expect(await claimBrief(file, 1)).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("bullpen: warning:"));
  });

  it("does not charge a review again when a failed delegate restores the mark", async () => {
    await delegated("x");
    await markSession(file);
    await addMessage(file, 100);
    const claim = await claimBrief(file, 1);
    await addMessage(file, 7);
    expect(await review("x")).toBe(7);
    await claim?.finish([]);

    expect((await claimBrief(file, 1))?.shares).toEqual([100]);
  });

  it("warns and measures nothing for a mistyped session path", async () => {
    const warn = vi.spyOn(console, "error").mockImplementation(() => {});
    // Same file name, so the stored state would otherwise be used silently.
    const typo = path.join(dir, "elsewhere", "session.jsonl");
    await delegated("a");
    await addMessage(file, 6);
    let recorded = false;

    await captureReview("a", typo, async () => {
      recorded = true;
    });
    await markSession(file);
    const claim = await claimBrief(typo, 1);

    expect(recorded).toBe(false);
    expect(claim).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("session file not found"));
  });
});
